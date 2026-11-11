"""Azure DevOps through the review queue: what counts as a read, and that changes wait for the owner.

The DevOps server is never started here: azure_devops._session is replaced by a fake that records what it was asked.
"""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import azure_devops as ado
import connection_actions as a
import connections as c

TOOLS = {
    'core_list_projects': {'name': 'core_list_projects', 'description': 'Retrieve a list of projects.',
                           'inputSchema': {'type': 'object', 'properties': {'top': {'type': 'number'}}}},
    'wit_work_item_write': {'name': 'wit_work_item_write', 'description': 'Create or update work items.',
                            'inputSchema': {'type': 'object', 'required': ['action', 'project'],
                                            'properties': {'action': {'enum': ['create', 'update']}, 'project': {}}}},
    'wit_backlog': {'name': 'wit_backlog', 'description': 'Backlogs.',
                    'inputSchema': {'type': 'object', 'required': ['action'],
                                    'properties': {'action': {'enum': ['list', 'list_work_items', 'reorder']}}}},
    'brand_new_tool': {'name': 'brand_new_tool', 'description': 'Added by a later server version.',
                       'inputSchema': {'type': 'object', 'properties': {}}},
}


class ClassificationTests(unittest.TestCase):
    def test_reads_and_changes(self):
        self.assertTrue(ado.is_read('core_list_projects', {}))
        self.assertTrue(ado.is_read('wit_backlog', {'action': 'list'}))
        self.assertFalse(ado.is_read('wit_backlog', {'action': 'reorder'}))
        self.assertFalse(ado.is_read('wit_work_item_write', {'action': 'create'}))
        self.assertFalse(ado.is_read('repo_create_branch', {}))
        # A tool this list does not know about is a change until someone reviews it.
        self.assertFalse(ado.is_read('brand_new_tool', {}))
        # Downloading an artifact to a folder is not a plain read.
        self.assertTrue(ado.is_read('pipelines_artifact', {'action': 'download'}))
        self.assertFalse(ado.is_read('pipelines_artifact', {'action': 'download', 'destinationPath': 'x'}))

    def test_slugs_round_trip_and_reject_other_providers(self):
        self.assertEqual(ado.slug_of('wit_query'), 'AZURE_DEVOPS_WIT_QUERY')
        self.assertEqual(ado.tool_name('AZURE_DEVOPS_WIT_QUERY'), 'wit_query')
        with self.assertRaises(c.ConnectionError):
            ado.tool_name('GITHUB_CREATE_AN_ISSUE')

    def test_organization_names(self):
        for good in ('devsecopslabz', 'agent-box', 'a1'):
            self.assertEqual(ado.organization({'organization': good}), good)
        for bad in ('', 'dev.azure.com/x', '-x', 'a b', '../x'):
            with self.assertRaises(c.ConnectionError):
                ado.organization({'organization': bad})

    def test_search_marks_changes(self):
        with patch.object(ado, 'tools', lambda row: TOOLS):
            found = {t['slug']: t['kind'] for t in ado.search({'organization': 'org'}, 'work item')['tools']}
        self.assertEqual(found['AZURE_DEVOPS_WIT_WORK_ITEM_WRITE'], 'change (needs approval)')


class QueueTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.row = {'organization': 'devsecopslabz', 'agents': ['patch'], 'access': 'approval'}
        self.calls = []
        self.answer = {'content': [{'type': 'text', 'text': '{"id": 42}'}]}
        for p in (patch.object(a, 'DATABASE', Path(temp.name) / 'queue.db'),
                  patch.object(c, 'load', lambda: {'azure_devops': self.row}),
                  patch.object(c.context, 'audit', lambda *args: None),
                  patch.object(ado, 'has_token', lambda org: True),
                  patch.object(ado, 'tools', lambda row: TOOLS),
                  patch.object(ado, '_session', self.session)):
            p.start()
            self.addCleanup(p.stop)

    def session(self, org, requests, timeout=90):
        self.calls.append((org, requests))
        if isinstance(self.answer, Exception):
            raise self.answer
        return [self.answer]

    def change(self):
        return {'provider': 'azure_devops', 'slug': 'AZURE_DEVOPS_WIT_WORK_ITEM_WRITE',
                'arguments': {'action': 'create', 'project': 'Labs'}, 'summary': 'Create a bug'}

    def test_read_runs_straight_away(self):
        result = a.execute_read({'provider': 'azure_devops', 'slug': 'AZURE_DEVOPS_CORE_LIST_PROJECTS', 'arguments': {}}, 'patch')
        self.assertEqual(result['data'], {'id': 42})
        self.assertEqual(self.calls[0][1], [('tools/call', {'name': 'core_list_projects', 'arguments': {}})])

    def test_a_change_cannot_be_run_as_a_read(self):
        for slug, args in (('AZURE_DEVOPS_WIT_WORK_ITEM_WRITE', {'action': 'create', 'project': 'Labs'}),
                           ('AZURE_DEVOPS_WIT_BACKLOG', {'action': 'reorder'}),
                           ('AZURE_DEVOPS_BRAND_NEW_TOOL', {})):
            with self.assertRaises(c.ConnectionError):
                a.execute_read({'provider': 'azure_devops', 'slug': slug, 'arguments': args}, 'patch')
        self.assertEqual(self.calls, [])

    def test_change_waits_for_approval_then_runs_once(self):
        staged = a.stage(self.change(), 'patch')
        self.assertEqual(staged['status'], 'pending')
        self.assertEqual(self.calls, [])
        self.assertEqual(a.decide({'id': staged['id']}, 'approve')['status'], 'succeeded')
        self.assertEqual(len(self.calls), 1)
        with self.assertRaises(c.ConnectionError):
            a.decide({'id': staged['id']}, 'approve')
        self.assertEqual(len(self.calls), 1)

    def test_read_only_and_unassigned_agents_cannot_ask_for_changes(self):
        self.row['access'] = 'read_only'
        with self.assertRaises(c.ConnectionError):
            a.stage(self.change(), 'patch')
        self.row['access'] = 'approval'
        with self.assertRaises(c.ConnectionError):
            a.stage(self.change(), 'gate')

    def test_switching_organization_voids_a_waiting_change(self):
        staged = a.stage(self.change(), 'patch')
        self.row['organization'] = 'agentbox'
        with self.assertRaises(c.ConnectionError):
            a.decide({'id': staged['id']}, 'approve')
        self.assertEqual(self.calls, [])

    def test_failed_and_lost_answers(self):
        self.answer = {'isError': True, 'content': [{'type': 'text', 'text': 'TF401019: project not found'}]}
        self.assertEqual(a.decide({'id': a.stage(self.change(), 'patch')['id']}, 'approve')['status'], 'failed')
        # No answer at all: the change may have happened, so it is uncertain and never retried.
        self.answer = c.ConnectionError('Azure DevOps did not answer in time.')
        body = self.change()
        body['arguments']['project'] = 'Other'
        self.assertEqual(a.decide({'id': a.stage(body, 'patch')['id']}, 'approve')['status'], 'uncertain')

    def test_destination_paths_are_refused(self):
        body = self.change()
        body['arguments']['destinationPath'] = 'out'
        with self.assertRaises(c.ConnectionError):
            a.stage(body, 'patch')

    def test_missing_token_says_how_to_add_it(self):
        with patch.object(ado, 'has_token', lambda org: False):
            with self.assertRaises(c.ConnectionError) as caught:
                a.execute_read({'provider': 'azure_devops', 'slug': 'AZURE_DEVOPS_CORE_LIST_PROJECTS', 'arguments': {}}, 'patch')
        self.assertIn('security add-generic-password', str(caught.exception))


class SimpleReadTests(unittest.TestCase):
    def test_repositories_view_lists_a_projects_repos(self):
        seen = []
        with patch.object(ado, 'call', lambda row, slug, args: seen.append((slug, args)) or []):
            ado.read({'organization': 'org'}, 'repositories', ' DevSecOps_Dojo ')
        self.assertEqual(seen, [('AZURE_DEVOPS_REPO_REPOSITORY', {'action': 'list', 'project': 'DevSecOps_Dojo'})])
        with self.assertRaises(c.ConnectionError):
            ado.read({'organization': 'org'}, 'repositories', '')

    def test_unsupported_view_points_to_action_search(self):
        with self.assertRaises(c.ConnectionError) as caught:
            c.read({'provider': 'azure_devops', 'operation': 'pipelines'})
        self.assertIn('scylax_connection_search', str(caught.exception))
        self.assertIn('repositories', str(caught.exception))


if __name__ == '__main__':
    unittest.main()
