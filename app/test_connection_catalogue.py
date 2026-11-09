"""Catalogue selection never grants access; account changes stay account-scoped."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace
import connections as c
import connection_catalogue as catalogue
import connection_actions as actions
from test_isolation import isolate_backups


def setUpModule():
    isolate_backups()


class CatalogueTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for item in (patch.object(catalogue, 'REGISTRY', self.root/'apps.json'),
                     patch.object(c, 'CONFIG', self.root/'connections.json'),
                     patch.object(c.context, 'audit', lambda *args: None)):
            item.start()
            self.addCleanup(item.stop)

    def test_live_json_catalogue_and_slack_exclusion(self):
        with patch.object(c, 'run', return_value=[
            {'slug': 'linear', 'name': 'Linear', 'tools_count': 47},
            {'slug': 'slack', 'name': 'Slack'},
            {'slug': '--bad', 'name': 'Invalid'}]):
            result = catalogue.search({'query': 'linear'})
        self.assertEqual([row['id'] for row in result['items']], ['linear'])

    def test_select_is_validated_persistent_and_unassigned(self):
        with patch.object(catalogue, 'search', return_value={'items': [
            {'id': 'linear', 'name': 'Linear', 'description': 'Issue tracking'}]}):
            self.assertEqual(catalogue.select({'slug': 'linear'})['selected'], 'linear')
        self.assertIn('linear', c.providers())
        self.assertEqual(c.load(), {})
        with patch.object(catalogue, 'search', return_value={'items': []}):
            with self.assertRaises(ValueError): catalogue.select({'slug': 'not_available'})

    def test_registry_cannot_replace_builtin_or_enable_slack(self):
        catalogue.REGISTRY.write_text(json.dumps({'github': ['Fake', 'Fake'], 'slack': ['Slack', 'x']}))
        self.assertEqual(c.providers()['github'][0], 'GitHub')
        self.assertNotIn('slack', c.providers())

    def test_disconnect_checks_the_exact_account(self):
        with patch.object(c, 'accounts', return_value={'github': [{'id': 'ca_one', 'status': 'ACTIVE'}]}), patch.object(c, 'run') as run:
            with self.assertRaises(ValueError): catalogue.disconnect({'provider': 'github', 'account': 'ca_other'})
            run.assert_not_called()

    def test_disconnect_unassigns_before_removing_shared_account(self):
        c.CONFIG.write_text(json.dumps({'github': {'account': 'ca_one', 'agents': [], 'access': 'approval'}}))
        with patch.object(c, 'accounts', return_value={'github': [{'id': 'ca_one', 'status': 'ACTIVE'}]}), patch.object(c, 'run', side_effect=c.ConnectionError('Uncertain removal')):
            with self.assertRaises(ValueError): catalogue.disconnect({'provider': 'github', 'account': 'ca_one'})
        self.assertTrue(c.load()['github']['removed'])

    def test_invalid_search_and_slug_do_not_call_cli(self):
        with patch.object(c, 'run') as run:
            for body in ({'query': '\n'}, {'query': 'x'*101}):
                with self.assertRaises(ValueError): catalogue.search(body)
            for slug in ('--help', '../gmail', 'slack'):
                with self.assertRaises(ValueError): catalogue.select({'slug': slug})
            run.assert_not_called()

    def test_generic_reads_enforce_account_and_block_changes(self):
        row={'account':'ca_linear','access':'read_only'}
        with patch.object(actions,'connection',return_value=row), patch.object(actions,'schema',return_value={'inputSchema':{}}), patch.object(c,'run',return_value={'ok':True}) as run:
            result=actions.execute_read({'provider':'linear','slug':'LINEAR_LIST_ISSUES','arguments':{}})
            self.assertTrue(result['data']['ok'])
            self.assertIn('ca_linear',run.call_args.args[0])
            with self.assertRaises(ValueError):actions.execute_read({'provider':'linear','slug':'LINEAR_DELETE_ISSUE','arguments':{}})
            self.assertEqual(run.call_count,1)

    def test_setup_commands_accept_plain_text_without_returning_cli_logs(self):
        result=SimpleNamespace(returncode=0,stdout='Signed out successfully',stderr='')
        with patch.object(c.subprocess,'run',return_value=result):
            self.assertEqual(c.run(['logout','--yes'],structured=False),{'completed':True})

    def test_empty_accounts_do_not_imply_a_signed_in_cli(self):
        with patch.dict(c.CACHE), patch.object(c,'run',side_effect=c.ConnectionError('Sign in required')):
            self.assertEqual(c.accounts(True),{})
            self.assertFalse(c.CACHE['signed_in'])

    def test_signed_in_cli_can_have_no_connected_apps(self):
        with patch.dict(c.CACHE), patch.object(c,'run',side_effect=[{'account_type':'human'},{}]):
            self.assertEqual(c.accounts(True),{})
            self.assertTrue(c.CACHE['signed_in'])
