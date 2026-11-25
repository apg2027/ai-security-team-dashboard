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
        # Exercise both default stores on every host, independent of local auth settings.
        for platform, command in (('darwin', 'security add-generic-password'),
                                  ('linux', 'az keyvault secret set')):
            with (self.subTest(platform=platform),
                  patch.dict('os.environ', {'SCYLAX_ADO_AUTH': 'pat', 'SCYLAX_SECRETS': '',
                                            'SCYLAX_KEY_VAULT': ''}),
                  patch.object(ado.secret_store.sys, 'platform', platform),
                  patch.object(ado, 'has_token', lambda org: False)):
                with self.assertRaises(c.ConnectionError) as caught:
                    a.execute_read({'provider': 'azure_devops', 'slug': 'AZURE_DEVOPS_CORE_LIST_PROJECTS', 'arguments': {}}, 'patch')
                self.assertIn('personal access token', str(caught.exception))
                self.assertIn(command, str(caught.exception))
                self.assertIn(self.row['organization'], str(caught.exception))
        self.assertEqual(self.calls, [])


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


class SignInTests(unittest.TestCase):
    """How the server is told to sign in: a stored token, the managed identity in Azure, or the az CLI locally."""
    BASE = {k: '' for k in ('SCYLAX_ADO_AUTH', 'SCYLAX_ADO_TENANT', 'IDENTITY_ENDPOINT', 'IDENTITY_HEADER',
                            'AZURE_FEDERATED_TOKEN_FILE', 'SCYLAX_IMDS', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET')}
    AZURE = {'SCYLAX_ADO_AUTH': 'identity', 'IDENTITY_ENDPOINT': 'http://localhost:42356/msi/token',
             'IDENTITY_HEADER': 'h', 'AZURE_CLIENT_ID': 'client-id', 'AZURE_CLIENT_SECRET': 'never-passed'}

    def setUp(self):
        self.saved = {}
        loading = patch.object(c, 'load', lambda: self.saved)
        loading.start()
        self.addCleanup(loading.stop)

    def launch(self, env, az='/opt/homebrew/bin/az'):
        with patch.dict('os.environ', {**self.BASE, **env}), patch.object(ado, '_az', lambda: az), \
                patch.object(ado, '_token', lambda org: 'the-pat'):
            return ado._launch('org', '/opt/node/bin/npx')

    def test_saved_setting_reaches_every_process_and_the_environment_wins(self):
        self.saved = {'azure_devops': {'organization': 'org', 'auth': 'identity'}}
        self.assertEqual(self.launch({})[0], ['-a', 'azcli'])
        self.assertEqual(self.launch({'SCYLAX_ADO_AUTH': 'pat'})[0], ['-a', 'pat'])

    def test_pat_by_default(self):
        args, env = self.launch({})
        self.assertEqual(args, ['-a', 'pat'])
        self.assertIn('PERSONAL_ACCESS_TOKEN', env)

    def test_managed_identity_in_azure_carries_no_token_or_secret(self):
        args, env = self.launch(self.AZURE)
        self.assertEqual(args, ['-a', 'env'])
        self.assertEqual(env['AZURE_TOKEN_CREDENTIALS'], 'prod')
        self.assertEqual((env['IDENTITY_ENDPOINT'], env['AZURE_CLIENT_ID']), (self.AZURE['IDENTITY_ENDPOINT'], 'client-id'))
        self.assertNotIn('PERSONAL_ACCESS_TOKEN', env)
        self.assertNotIn('AZURE_CLIENT_SECRET', env)

    def test_devops_uses_its_identity_without_changing_vertex_or_exporting_overrides(self):
        args,env=self.launch({**self.AZURE,'SCYLAX_ADO_CLIENT_ID':'connector-identity'})
        self.assertEqual(args,['-a','env'])
        self.assertEqual(env['AZURE_CLIENT_ID'],'connector-identity')
        self.assertNotIn('SCYLAX_ADO_CLIENT_ID',env)
        self.assertNotIn('AZURE_CLIENT_SECRET',env)

    def test_az_cli_on_a_mac(self):
        args, env = self.launch({'SCYLAX_ADO_AUTH': 'identity', 'SCYLAX_ADO_TENANT': 'tenant-id'})
        self.assertEqual(args, ['-a', 'azcli', '-t', 'tenant-id'])
        self.assertIn('/opt/homebrew/bin', env['PATH'].split(':'))
        self.assertNotIn('PERSONAL_ACCESS_TOKEN', env)

    def test_devops_only_az_login_is_used_when_signed_in(self):
        with tempfile.TemporaryDirectory() as folder:
            with patch.object(ado, 'AZ_PROFILE', Path(folder)):
                self.assertNotIn('AZURE_CONFIG_DIR', self.launch({'SCYLAX_ADO_AUTH': 'identity'})[1])
                (Path(folder) / 'azureProfile.json').write_text('{}')
                self.assertEqual(self.launch({'SCYLAX_ADO_AUTH': 'identity'})[1]['AZURE_CONFIG_DIR'], folder)

    def test_identity_without_az_or_azure_says_what_to_do(self):
        with self.assertRaises(c.ConnectionError) as caught:
            self.launch({'SCYLAX_ADO_AUTH': 'identity'}, az=None)
        self.assertIn('az login', str(caught.exception))

    def test_readiness_and_help_follow_the_mode(self):
        with patch.dict('os.environ', {**self.BASE, **self.AZURE}):
            self.assertTrue(ado.has_token('org'))
            self.assertIn('managed identity', ado.token_help('org'))
        with patch.dict('os.environ', {**self.BASE, 'SCYLAX_ADO_AUTH': 'nonsense'}):
            self.assertFalse(ado.has_token('org'))
            self.assertIn('pat or identity', ado.token_help('org'))


if __name__ == '__main__':
    unittest.main()
