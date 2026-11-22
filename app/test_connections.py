"""Run with python3 -m unittest test_connections; no live accounts are changed."""
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
import connections as c
import resource_files
import wingman_connection

class ConnectionsTest(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);self.home=self.root/'agent';self.home.mkdir()
        self.config=self.home/'config.yaml';self.config.write_text('model: original\nmcp_servers:\n  existing:\n    command: existing\n')
        self.vault=self.root/'vault';self.vault.mkdir();(self.vault/'.obsidian').mkdir();(self.vault/'note.md').write_text('# Test\nKnowledge.')
        catalog={'github':[{'id':'ca_test','status':'ACTIVE'}]}
        pairing=patch.object(wingman_connection,'pairing_status',return_value={'paired':False,'connection_state':'not_connected'})
        pairing.start();self.addCleanup(pairing.stop)
        patches=[patch.object(wingman_connection,'status',return_value={'installed':True,'status':'not_configured'}),patch.object(c,'CONFIG',self.root/'connections.json'),patch.object(resource_files,'BACKUPS',self.root/'backups'),patch.object(c.context,'_home',lambda p:self.home),patch.object(c.context,'roster',lambda:{'agents':[{'profile':'default','name':'Scylax'}]}),patch.object(c.context,'audit',lambda *a:None),patch.object(c,'accounts',lambda fresh=False:catalog)]
        for item in patches:item.start();self.addCleanup(item.stop)
    def assign(self):
        return c.configure({'provider':'obsidian','action':'save','vault':str(self.vault),'agents':['default']})
    def test_apps_with_an_active_composio_account_are_listed(self):
        catalog={'github':[{'id':'ca_g','status':'ACTIVE'}],
                 'azure_monitor_activity_log':[{'id':'ca_a','status':'ACTIVE'}],
                 'googlemeet':[{'id':'ca_m','status':'EXPIRED'},{'id':'ca_n','status':'ACTIVE'}],
                 'cloudflare':[{'id':'ca_c','status':'EXPIRED'}],'slack':[{'id':'ca_s','status':'ACTIVE'}],
                 'Bad Slug':[{'id':'ca_b','status':'ACTIVE'}]}
        with patch.object(c,'accounts',lambda fresh=False:catalog):
            rows={r['id']:r for r in c.snapshot()['connections']}
        self.assertEqual(rows['azure_monitor_activity_log']['name'],'Azure Monitor Activity Log')
        self.assertTrue(rows['azure_monitor_activity_log']['connected'])
        self.assertEqual(rows['googlemeet']['name'],'Google Meet')
        self.assertEqual(rows['github']['name'],'GitHub')  # built-in names win
        self.assertEqual(rows['slack']['name'],'Slack')  # readable as a tool once its account is active
        for hidden in ('cloudflare','Bad Slug'):self.assertNotIn(hidden,rows)
    def test_assigned_app_stays_listed_after_its_account_expires(self):
        self.root.joinpath('connections.json').write_text(json.dumps({'cloudflare':{'agents':['default']},'googledrive':{'agents':['default'],'removed':True}}))
        listed=c.providers({'cloudflare':[{'id':'ca_c','status':'EXPIRED'}]})
        self.assertIn('cloudflare',listed);self.assertNotIn('googledrive',listed)
    def test_providers_without_a_catalog_never_call_composio(self):
        with patch.object(c,'run',side_effect=AssertionError('called Composio')),patch.dict(c.CACHE,{'accounts':{'microsoft_teams':[{'id':'ca_t','status':'ACTIVE'}]}}):
            self.assertEqual(c.providers()['microsoft_teams'][0],'Microsoft Teams')
    def test_devops_sign_in_choice_is_saved_and_checked(self):
        with patch.dict(os.environ,{'SCYLAX_ADO_AUTH':''}):
            c.configure({'provider':'azure_devops','action':'save','organization':'hermes-admin','auth':'identity','agents':['default']})
            self.assertEqual(c.load()['azure_devops']['auth'],'identity')
            self.assertEqual(next(r for r in c.snapshot()['connections'] if r['id']=='azure_devops')['auth'],'identity')
            with self.assertRaises(c.ConnectionError):
                c.configure({'provider':'azure_devops','action':'save','organization':'hermes-admin','auth':'password','agents':['default']})
    def test_assigned_vault_and_existing_mcp(self):
        self.assign()
        result=c.read({'provider':'obsidian','operation':'note','query':'note.md'},profile='default')
        self.assertIn('Knowledge',result['data']['text']);self.assertIn('existing:',self.config.read_text());self.assertIn('scylax-connections:',self.config.read_text())
        self.assertTrue(list((self.root/'backups').glob('config.yaml.*')))
    def test_staging_mcp_receives_only_explicit_state_paths(self):
        import yaml
        with patch.dict(os.environ,{'MPA_STAGING_RUNTIME':'1','JMC_TOKEN':'not-for-agent'}),patch.object(c.context,'DATA_DIR',self.root/'dashboard'):
            self.assign()
        server=yaml.safe_load(self.config.read_text())['mcp_servers']['scylax-connections']
        self.assertEqual(server['env']['JMC_DATA_DIR'],str(self.root/'dashboard'))
        self.assertEqual(server['env']['HERMES_HOME'],str(self.home))
        self.assertTrue(server['env']['SCYLAX_NATIVE_KEY'])
        self.assertNotIn('IDENTITY_HEADER',server['env'])
    def test_pause_rechecks_access_and_remove_unassigns(self):
        self.assign();c.configure({'provider':'obsidian','action':'pause'})
        with self.assertRaises(c.ConnectionError):c.read({'provider':'obsidian','operation':'notes'},profile='default')
        self.assertNotIn('scylax-connections:',self.config.read_text())
        c.configure({'provider':'obsidian','action':'resume'})
        self.assertIn('scylax-connections:',self.config.read_text())
        c.configure({'provider':'obsidian','action':'remove'})
        self.assertNotIn('scylax-connections:',self.config.read_text());self.assertIn('existing:',self.config.read_text())
    def test_cloud_vault_replaces_chosen_folder(self):
        cloud=self.root/'cloud';cloud.mkdir();(cloud/'.obsidian').mkdir();(cloud/'wiki.md').write_text('# Wiki\nCloud copy.')
        with patch.dict(os.environ,{'OBSIDIAN_VAULT_PATH':str(cloud),'OBSIDIAN_VAULT_NAME':'LLMWiki'}):
            self.assertEqual(c.load(),{'obsidian':{'vault':str(cloud.resolve())}})
            c.configure({'provider':'obsidian','action':'save','vault':'/not/used','agents':['default']})
            result=c.read({'provider':'obsidian','operation':'note','query':'wiki.md'},profile='default')
            self.assertIn('Cloud copy',result['data']['text'])
            snap=c.snapshot();row=next(x for x in snap['connections'] if x['id']=='obsidian')
            self.assertEqual(snap['cloud_vault'],str(cloud.resolve()));self.assertEqual(snap['vaults'],[])
            self.assertEqual(row['vault_name'],'LLMWiki');self.assertEqual(row['status'],'connected')
        with patch.dict(os.environ,{'OBSIDIAN_VAULT_PATH':'relative/path'}):
            self.assertEqual(c.cloud_vault(),'')
    def test_unassigned_agent_denied(self):
        self.assign()
        with self.assertRaises(c.ConnectionError):c.read({'provider':'obsidian','operation':'notes'},profile='dev')
    def test_path_traversal_hidden_files_and_symlink_escape(self):
        self.assign();outside=self.root/'secret.md';outside.write_text('secret');(self.vault/'escape.md').symlink_to(outside)
        for query in ('../secret.md','escape.md','/etc/passwd','.obsidian/config.md'):
            with self.subTest(query=query),self.assertRaises(c.ConnectionError):c.read({'provider':'obsidian','operation':'note','query':query},profile='default')
    def test_unknown_accounts_and_agents(self):
        for body in ({'account':'arbitrary','agents':[]},{'account':'ca_test','agents':['unknown']}):
            with self.assertRaises(c.ConnectionError):c.configure({'provider':'github','action':'save',**body})
    def test_no_generic_write_or_url_passthrough(self):
        for body in ({'provider':'github','operation':'create_issue'},{'provider':'github','operation':'issues','query':'https://attacker.invalid'}):
            with self.assertRaises(c.ConnectionError):c.read(body)
    def test_oauth_links_are_https_composio_only(self):
        self.assertEqual(c.authorization_url({'data':{'redirect_url':'https://connect.composio.dev/test'}}),'https://connect.composio.dev/test')
        for url in ('javascript:alert(1)','http://composio.dev/test','https://composio.dev.attacker.invalid/test'):
            self.assertIsNone(c.authorization_url({'url':url}))
    def test_additional_account_label_required(self):
        with patch.object(c,'run') as run:
            with self.assertRaises(c.ConnectionError):c.connect({'provider':'github'})
            run.assert_not_called()
    def test_rollback_profile_failure(self):
        original=self.config.read_text()
        with patch.object(c,'sync_profiles',side_effect=RuntimeError('failure')):
            with self.assertRaises(RuntimeError):self.assign()
        self.assertEqual(self.config.read_text(),original);self.assertFalse(c.CONFIG.exists())
    def test_mail_calendar_restriction_is_preserved(self):
        c.CONFIG.write_text(json.dumps({'gmail':{'agents':['dev']}}))
        with self.assertRaises(c.ConnectionError):c.read({'provider':'gmail','operation':'messages'},profile='dev')
        with patch.object(c.context,'roster',lambda:{'agents':[{'profile':'dev','name':'Dev'}]}):
            with self.assertRaises(c.ConnectionError):c.configure({'provider':'googlecalendar','action':'save','agents':['dev']})

    def test_login_idempotent_and_pending_retention(self):
        from unittest.mock import MagicMock
        mock_proc = MagicMock()
        mock_proc.poll.return_value = None
        mock_proc.wait.side_effect = lambda timeout=None: time.sleep(0.5)
        with patch.object(c, 'run', return_value={'url': 'https://dashboard.composio.dev/?cliKey=test-123'}), \
             patch('subprocess.Popen', return_value=mock_proc):
            c.login({'reset': True})
            r1 = c.login()
            self.assertEqual(r1['url'], 'https://dashboard.composio.dev/?cliKey=test-123')
            self.assertTrue(c.LOGIN['pending'])
            r2 = c.login()
            self.assertEqual(r2['url'], 'https://dashboard.composio.dev/?cliKey=test-123')
            self.assertTrue(r2.get('pending'))
            snap = c.snapshot()
            self.assertTrue(snap['signing_in'])
            self.assertEqual(snap['signin_url'], 'https://dashboard.composio.dev/?cliKey=test-123')
            c.login({'reset': True})

    def test_github_repo_normalization_with_orgs_prefix(self):
        with patch('server.start_github_refresh'):
            result = c.save_github_repos({'repos': [
                'https://github.com/orgs/AISWFACTORY/jarvis-source',
                'http://github.com/organizations/Latestinc/scylax.ai.git',
                'Mobz22/my-repo/'
            ]})
            self.assertEqual(result['picked'], [
                'AISWFACTORY/jarvis-source',
                'Latestinc/scylax.ai',
                'Mobz22/my-repo'
            ])
        self.assign()
        with patch.object(c, 'proxy', return_value={'issues': []}) as mock_proxy:
            c.read({'provider': 'github', 'operation': 'issues', 'query': 'https://github.com/orgs/AISWFACTORY/jarvis-source'})
            mock_proxy.assert_called_once()
            called_url = mock_proxy.call_args[0][2]
            self.assertEqual(called_url, 'https://api.github.com/repos/AISWFACTORY/jarvis-source/issues?state=open&per_page=30')

    def test_pollers_find_composio_resolution(self):
        import importlib.util
        gh_spec = importlib.util.spec_from_file_location('gh_poll', str(Path(__file__).resolve().parent.parent / 'personal' / 'github-poll.py'))
        gh = importlib.util.module_from_spec(gh_spec)
        gh_spec.loader.exec_module(gh)
        self.assertTrue(callable(gh.find_composio))
        resolved = gh.find_composio()
        self.assertIsInstance(resolved, Path)

    def test_cross_origin_mutations_are_blocked(self):
        class Request:
            headers={'Host':'127.0.0.1:8900','Origin':'https://attacker.invalid'}
            def _send(self,status,data):self.status=status
            def _read_body(self):raise AssertionError('Body should not be read')
        request=Request();c.handle(request,'POST','/api/connections/configure');self.assertEqual(request.status,403)

    def test_get_connections_returns_200_on_linux_without_key_vault(self):
        import secret_store
        c.CONFIG.write_text(json.dumps({
            'azure_devops': {'organization': 'demo-org', 'auth': 'pat'},
            'microsoft_security': {'tenant_id': '11111111-1111-1111-1111-111111111111',
                                   'client_id': '22222222-2222-2222-2222-222222222222', 'auth': 'app'},
            'aws_security': {'region': 'eu-west-1', 'access_key_id': 'AKIAIOSFODNN7EXAMPLE', 'auth': 'keys'},
            'gcp_security': {'project_id': 'demo-project', 'service_account': 'scylax@demo-project.iam.gserviceaccount.com', 'auth': 'key'},
        }))

        class Request:
            headers = {}
            def _query(self): return {}
            def _send(self, status, data):
                self.status = status
                self.data = data

        request = Request()
        with patch.dict(os.environ, {'SCYLAX_SECRETS': '', 'SCYLAX_KEY_VAULT': '', 'SCYLAX_ADO_AUTH': ''}), \
                patch.object(secret_store.sys, 'platform', 'linux'):
            c.handle(request, 'GET', '/api/connections')
        self.assertEqual(request.status, 200)
        rows = {row['id']: row for row in request.data['connections']}
        for provider in ('azure_devops', 'microsoft_security', 'aws_security', 'gcp_security'):
            self.assertFalse(rows[provider]['connected'], provider)
            self.assertIn('SCYLAX_KEY_VAULT', rows[provider]['secret_help'], provider)


class StagingConnectionsHttpTest(unittest.TestCase):
    """End-to-end HTTP GET /api/connections on Linux without SCYLAX_KEY_VAULT or Composio login."""

    def test_http_get_connections_returns_usable_200_payload_without_key_vault(self):
        import threading
        import urllib.request
        from http.server import ThreadingHTTPServer
        import secret_store
        import server

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            handler = type('H', (server.Handler,), {'log_message': lambda *a: None})
            http = ThreadingHTTPServer(('127.0.0.1', 0), handler)
            worker = threading.Thread(target=http.serve_forever, daemon=True)
            worker.start()
            self.addCleanup(lambda: (http.shutdown(), http.server_close(), worker.join(timeout=2)))
            with patch.object(server, 'GATE_ON', False), \
                    patch.object(c, 'CONFIG', root / 'connections.json'), \
                    patch.object(wingman_connection, 'pairing_status',
                                 return_value={'paired': False, 'connection_state': 'not_connected'}), \
                    patch.object(c.context, 'roster', lambda: {'agents': [{'profile': 'default', 'name': 'Atlas'}]}), \
                    patch.dict(os.environ, {'SCYLAX_SECRETS': '', 'SCYLAX_KEY_VAULT': '', 'SCYLAX_ADO_AUTH': '',
                                            'MPA_STAGING_RUNTIME': '1', 'CONTAINER_APP_NAME': 'mpa-dashboard-staging'}), \
                    patch.object(secret_store.sys, 'platform', 'linux'), \
                    patch.object(c, 'run', side_effect=c.ConnectionError('Sign in to Composio to manage accounts.')):
                c.CACHE.update(at=0, accounts={}, error=None, signed_in=False)
                with urllib.request.urlopen(f'http://127.0.0.1:{http.server_port}/api/connections', timeout=5) as response:
                    self.assertEqual(response.status, 200)
                    payload = json.loads(response.read().decode('utf-8'))
        for field in ('connections', 'wingman', 'vaults', 'cloud_vault', 'agents', 'signed_in', 'error'):
            self.assertIn(field, payload)
        self.assertFalse(payload['signed_in'])
        self.assertIn('Composio', payload['error'])
        rows = {row['id']: row for row in payload['connections']}
        for expected in ('github', 'gmail', 'googlecalendar', 'notion', 'obsidian', 'azure_devops',
                         'microsoft_security', 'aws_security', 'aws_monitor', 'gcp_security', 'gcp_monitor'):
            self.assertIn(expected, rows)
        self.assertFalse(rows['azure_devops']['connected'])
        self.assertEqual(rows['azure_devops']['status'], 'not_connected')
        self.assertIn('SCYLAX_KEY_VAULT', rows['azure_devops']['secret_help'])



class ToolRefusalTest(unittest.TestCase):
    """A failed `composio execute` that says why is passed on; anything else stays the generic account message."""
    def fail(self, stdout):
        done = type('R', (), {'returncode': 1, 'stdout': stdout, 'stderr': ''})()
        with patch.object(c.subprocess, 'run', return_value=done), self.assertRaises(c.ConnectionError) as caught:
            c.run(['execute', 'X'])
        return str(caught.exception)

    def test_refusal_reason_reaches_the_agent(self):
        out = json.dumps({'successful': False, 'error': 'Invalid request data provided\n- start_time is required.'})
        self.assertEqual(self.fail('notice line\n' + out),
                         'The service refused the request: Invalid request data provided - start_time is required.')

    def test_other_failures_keep_the_generic_message(self):
        for stdout in ('', 'Error: network down', json.dumps({'successful': True}), json.dumps({'successful': False, 'error': ''})):
            self.assertIn('Check the selected account', self.fail(stdout))


if __name__ == '__main__':
    unittest.main()
