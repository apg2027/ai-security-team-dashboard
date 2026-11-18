"""Microsoft Security: settings, what counts as a read, the guards on blocking, and the review queue.

Microsoft is never called here: ms_security._request is replaced by a fake that records each call.
"""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import connection_actions as a
import connections as c
import ms_security as ms

TENANT = '028ce316-bc02-4ac2-b07f-532d8398592a'
CLIENT = '11111111-2222-3333-4444-555555555555'
DEVICE = 'a' * 40
USER_ID = '99999999-8888-7777-6666-555555555555'


class FakeMicrosoft:
    def __init__(self):
        self.calls = []
        self.roles = []
        self.fail = {}  # path suffix -> exception

    def __call__(self, row, api, method, path, name, body=None, query=None, timeout=60):
        self.calls.append((api, method, path, body, query))
        for suffix, error in self.fail.items():
            if path.endswith(suffix):
                raise error
        if path.endswith('/transitiveMemberOf'):
            return {'value': [{'@odata.type': '#microsoft.graph.directoryRole', 'displayName': r} for r in self.roles]
                    + [{'@odata.type': '#microsoft.graph.group', 'displayName': 'Sales'}]}
        if path.startswith('/users/') and method == 'GET':
            return {'id': USER_ID, 'userPrincipalName': 'pat@contoso.com', 'accountEnabled': True}
        if path.endswith('/incidents') or path.endswith('/machines'):
            return {'value': [{'id': '1'}], '@odata.nextLink': 'https://graph.microsoft.com/next?$skiptoken=secret'}
        return {}


class SettingsTests(unittest.TestCase):
    def test_settings_are_checked(self):
        saved = ms.settings_from({'tenant_id': TENANT.upper(), 'client_id': CLIENT, 'auth': 'app',
                                  'protected': 'BreakGlass@contoso.com\n\nbreakglass@contoso.com, ' + USER_ID})
        self.assertEqual(saved['tenant_id'], TENANT)
        self.assertEqual(saved['protected'], ['breakglass@contoso.com', USER_ID])
        for bad in ({'tenant_id': 'contoso'}, {'tenant_id': TENANT, 'auth': 'app'},
                    {'tenant_id': TENANT, 'client_id': CLIENT, 'auth': 'password'},
                    {'tenant_id': TENANT, 'client_id': CLIENT, 'protected': 'not an account'},
                    {'tenant_id': TENANT, 'client_id': CLIENT, 'sentinel_workspace': 'soc-workspace'}):
            with self.assertRaises(c.ConnectionError):
                ms.settings_from(bad)
        self.assertEqual(ms.settings_from({'tenant_id': TENANT, 'auth': 'identity'})['client_id'], '')

    def test_ready_never_reads_the_secret(self):
        row = {'tenant_id': TENANT, 'client_id': CLIENT, 'auth': 'app'}
        with patch.object(ms.secret_store, 'get', side_effect=AssertionError('read the secret')), \
                patch.object(ms.secret_store, 'exists', lambda name, account: account == CLIENT):
            self.assertTrue(ms.ready(row))
            self.assertFalse(ms.ready({**row, 'client_id': ''}))
        with patch.dict('os.environ', {'SCYLAX_MSSEC_AUTH': '', 'IDENTITY_ENDPOINT': '', 'SCYLAX_IMDS': ''}):
            self.assertFalse(ms.ready({**row, 'auth': 'identity'}))
            self.assertIn('runs in Azure', ms.setup_help({**row, 'auth': 'identity'}))


class ToolTests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeMicrosoft()
        p = patch.object(ms, '_request', self.fake)
        p.start()
        self.addCleanup(p.stop)
        self.row = {'tenant_id': TENANT, 'client_id': CLIENT, 'protected': ['breakglass@contoso.com']}

    def test_reads_and_changes(self):
        reads = {n for n in ms.TOOLS if ms.is_read(n)}
        self.assertIn('run_hunting_query', reads)
        self.assertTrue({'block_user', 'isolate_device', 'update_incident'}.isdisjoint(reads))
        kinds = {t['slug']: t['kind'] for t in ms.search(self.row, 'isolate device')['tools']}
        self.assertEqual(kinds['MICROSOFT_SECURITY_ISOLATE_DEVICE'], 'change (needs approval)')
        with self.assertRaises(c.ConnectionError):
            ms.tool_name('MICROSOFT_SECURITY_DELETE_TENANT')

    def test_arguments_are_checked(self):
        for slug, args in (('MICROSOFT_SECURITY_ISOLATE_DEVICE', {'device_id': 'abc', 'comment': 'Ransomware'}),
                           ('MICROSOFT_SECURITY_ISOLATE_DEVICE', {'device_id': DEVICE}),
                           ('MICROSOFT_SECURITY_LIST_INCIDENTS', {'status': 'open'}),
                           ('MICROSOFT_SECURITY_LIST_INCIDENTS', {'top': 500}),
                           ('MICROSOFT_SECURITY_LIST_ALERTS', {'url': 'https://evil.example'})):
            with self.assertRaises(c.ConnectionError):
                ms.check_arguments(slug, args)

    def test_reads_are_labelled_untrusted_and_drop_paging_tokens(self):
        result = ms.call(self.row, 'MICROSOFT_SECURITY_LIST_INCIDENTS', {'status': 'active', 'since': '2026-11-01'})
        self.assertIn('attackers', result['untrusted_data'])
        self.assertNotIn('skiptoken', str(result))
        self.assertIn('more_available', result['data'])
        self.assertEqual(self.fake.calls[0][4]['$filter'], "status eq 'active' and createdDateTime ge 2026-11-01T00:00:00Z")

    def test_sign_in_filter_escapes_the_user(self):
        ms.call(self.row, 'MICROSOFT_SECURITY_LIST_SIGN_INS', {'user': "o'brien@contoso.com", 'failures_only': True})
        self.assertEqual(self.fake.calls[0][4]['$filter'], "userPrincipalName eq 'o''brien@contoso.com' and status/errorCode ne 0")
        with self.assertRaises(c.ConnectionError):
            ms.call(self.row, 'MICROSOFT_SECURITY_LIST_SIGN_INS', {'user': "x' or 1 eq 1"})

    def test_block_disables_then_ends_sessions(self):
        result = ms.call(self.row, 'MICROSOFT_SECURITY_BLOCK_USER', {'user': 'pat@contoso.com', 'reason': '14 failed sign-ins then success'})
        writes = [(m, p, b) for _, m, p, b, _ in self.fake.calls if m != 'GET']
        self.assertEqual(writes, [('PATCH', f'/users/{USER_ID}', {'accountEnabled': False}),
                                  ('POST', f'/users/{USER_ID}/revokeSignInSessions', None)])
        self.assertTrue(result['sessions_revoked'])

    def test_block_still_reports_when_sessions_cannot_be_ended(self):
        self.fake.fail['/revokeSignInSessions'] = ms.ToolFailed('Microsoft Graph answered 403')
        result = ms.call(self.row, 'MICROSOFT_SECURITY_BLOCK_USER', {'user': 'pat@contoso.com', 'reason': 'leaked password in Teams'})
        self.assertFalse(result['sessions_revoked'])
        self.assertIn('could not be ended', result['note'])

    def test_block_refuses_admins_protected_accounts_and_unknowns(self):
        args = {'user': 'pat@contoso.com', 'reason': '14 failed sign-ins then success'}
        self.fake.roles = ['Global Administrator']
        with self.assertRaises(c.ConnectionError) as caught:
            ms.call(self.row, 'MICROSOFT_SECURITY_BLOCK_USER', args)
        self.assertIn('Global Administrator', str(caught.exception))
        self.fake.roles = []
        with self.assertRaises(c.ConnectionError):
            ms.call(self.row, 'MICROSOFT_SECURITY_BLOCK_USER', {**args, 'user': 'BreakGlass@contoso.com'})
        self.row['protected'].append(USER_ID)  # protected by object ID, asked for by name
        with self.assertRaises(c.ConnectionError):
            ms.call(self.row, 'MICROSOFT_SECURITY_BLOCK_USER', args)
        self.row['protected'].remove(USER_ID)
        self.fake.fail['/transitiveMemberOf'] = ms.ToolFailed('Microsoft Graph answered 403')
        with self.assertRaises(c.ConnectionError) as caught:
            ms.call(self.row, 'MICROSOFT_SECURITY_BLOCK_USER', args)
        self.assertIn('could not be checked', str(caught.exception))
        self.assertFalse([call for call in self.fake.calls if call[1] != 'GET'])

    def test_device_actions(self):
        ms.call(self.row, 'MICROSOFT_SECURITY_ISOLATE_DEVICE', {'device_id': DEVICE, 'comment': 'Ransomware on host'})
        self.assertEqual(self.fake.calls[-1][:4], ('defender', 'POST', f'/machines/{DEVICE}/isolate',
                                                   {'Comment': 'Ransomware on host', 'IsolationType': 'Full'}))

    def test_sentinel_needs_its_settings(self):
        with self.assertRaises(c.ConnectionError) as caught:
            ms.call(self.row, 'MICROSOFT_SECURITY_SENTINEL_QUERY_LOGS', {'query': 'SigninLogs | take 5'})
        self.assertIn('Sentinel is not set up', str(caught.exception))


class QueueTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.fake = FakeMicrosoft()
        self.row = {'tenant_id': TENANT, 'client_id': CLIENT, 'auth': 'app', 'agents': ['relay'], 'access': 'approval', 'protected': []}
        for p in (patch.object(a, 'DATABASE', Path(temp.name) / 'queue.db'),
                  patch.object(c, 'load', lambda: {'microsoft_security': self.row}),
                  patch.object(c.context, 'audit', lambda *args: None),
                  patch.object(ms, 'ready', lambda row: True),
                  patch.object(ms, '_request', self.fake)):
            p.start()
            self.addCleanup(p.stop)

    def isolate(self):
        return {'provider': 'microsoft_security', 'slug': 'MICROSOFT_SECURITY_ISOLATE_DEVICE',
                'arguments': {'device_id': DEVICE, 'comment': 'Ransomware beacon'}, 'summary': 'Isolate LAPTOP-7'}

    def test_reads_run_and_changes_cannot_be_run_as_reads(self):
        result = a.execute_read({'provider': 'microsoft_security', 'slug': 'MICROSOFT_SECURITY_LIST_INCIDENTS', 'arguments': {}}, 'relay')
        self.assertEqual(result['data']['data']['value'], [{'id': '1'}])
        with self.assertRaises(c.ConnectionError):
            a.execute_read({'provider': 'microsoft_security', **{k: v for k, v in self.isolate().items() if k != 'provider'}}, 'relay')
        with self.assertRaises(c.ConnectionError):
            a.stage({'provider': 'microsoft_security', 'slug': 'MICROSOFT_SECURITY_LIST_ALERTS', 'arguments': {}}, 'relay')
        self.assertEqual([call for call in self.fake.calls if call[1] != 'GET'], [])

    def test_isolation_waits_for_the_owner_even_with_full_access(self):
        self.row['access'] = 'full'
        staged = a.stage(self.isolate(), 'relay')
        self.assertEqual(staged['status'], 'pending')
        self.assertFalse([call for call in self.fake.calls if call[1] == 'POST'])
        self.assertEqual(a.decide({'id': staged['id']}, 'approve')['status'], 'succeeded')
        self.assertEqual(sum(1 for call in self.fake.calls if call[1] == 'POST'), 1)

    def test_full_access_runs_other_changes_straight_away(self):
        self.row['access'] = 'full'
        body = {'provider': 'microsoft_security', 'slug': 'MICROSOFT_SECURITY_UPDATE_INCIDENT',
                'arguments': {'incident_id': '42', 'status': 'inProgress'}}
        self.assertEqual(a.stage(body, 'relay')['status'], 'succeeded')

    def test_refusals_fail_and_lost_answers_stay_uncertain(self):
        self.fake.fail['/isolate'] = ms.ToolFailed('Defender for Endpoint answered 403')
        self.assertEqual(a.decide({'id': a.stage(self.isolate(), 'relay')['id']}, 'approve')['status'], 'failed')
        self.fake.fail['/isolate'] = ms.Unanswered('Defender for Endpoint did not answer.')
        body = self.isolate()
        body['arguments']['comment'] = 'Second attempt'
        self.assertEqual(a.decide({'id': a.stage(body, 'relay')['id']}, 'approve')['status'], 'uncertain')

    def test_a_blocked_admin_is_a_failed_request_not_a_crash(self):
        self.fake.roles = ['Security Administrator']
        body = {'provider': 'microsoft_security', 'slug': 'MICROSOFT_SECURITY_BLOCK_USER',
                'arguments': {'user': 'pat@contoso.com', 'reason': 'many failed sign-ins'}}
        decided = a.decide({'id': a.stage(body, 'relay')['id']}, 'approve')
        self.assertEqual(decided['status'], 'failed')
        self.assertIn('admin role', decided['result'])


class RefusalWordingTests(unittest.TestCase):
    """A 403 names the missing licence when Microsoft's answer says so, and the permission otherwise."""

    def refuse(self, api, name, message, code=403):
        import io
        import json
        import urllib.error
        body = io.BytesIO(json.dumps({'error': {'code': 'Forbidden', 'message': message}}).encode())
        error = urllib.error.HTTPError('https://example.invalid', code, 'Forbidden', {}, body)
        self.addCleanup(error.close)
        with patch.object(ms, '_token', return_value='tok'), \
                patch.object(ms.urllib.request, 'urlopen', side_effect=error), \
                self.assertRaises(ms.ToolFailed) as caught:
            ms._request({}, api, 'GET', '/x', name)
        return str(caught.exception)

    def test_defender_xdr_not_provisioned(self):
        text = self.refuse('graph', 'list_incidents', 'Unauthorized request - Account is not provisioned.')
        self.assertIn('licensing gap, not a missing permission', text)
        self.assertIn('Microsoft Defender XDR', text)
        self.assertNotIn('SecurityIncident.Read.All', text)

    def test_endpoint_without_licence(self):
        text = self.refuse('defender', 'list_devices', 'Unauthorized request - No active license found')
        self.assertIn('Defender for Endpoint licence', text)
        self.assertNotIn('Machine.Read.All', text)

    def test_sign_in_logs_need_entra_premium(self):
        text = self.refuse('graph', 'list_sign_ins', "Tenant is not a B2C tenant and doesn't have premium license")
        self.assertIn('Entra ID P1 or P2', text)

    def test_unknown_tool_with_a_licence_refusal_still_says_licence(self):
        text = self.refuse('graph', 'get_user', 'Account is not provisioned.')
        self.assertIn('the licence for this Microsoft service', text)

    def test_a_real_permission_refusal_still_names_the_permission(self):
        text = self.refuse('graph', 'list_alerts', 'Insufficient privileges to complete the operation.')
        self.assertIn('SecurityAlert.Read.All, or admin consent', text)
        self.assertNotIn('licen', text)


if __name__ == '__main__':
    unittest.main()
