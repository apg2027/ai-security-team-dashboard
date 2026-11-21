import json
from pathlib import Path
import sqlite3
import tempfile
import time
import unittest

import staging_login

TENANT = '028ce316-bc02-4ac2-b07f-532d8398592a'
USER = 'c799df04-2e51-439b-a1ce-c79429ce20d6'
CLIENT = '11111111-1111-4111-8111-111111111111'
ENV = {'CONTAINER_APP_NAME': 'mpa-dashboard-staging', 'MPA_LOGIN_ENABLED': '1',
       'MPA_LOGIN_TENANT_ID': TENANT, 'MPA_LOGIN_ALLOWED_USER_ID': USER,
       'MPA_LOGIN_CLIENT_ID': CLIENT, 'MPA_LOGIN_CLIENT_SECRET': 'private-client-secret'}


class Provider:
    def __init__(self, claims=None):
        self.claims = claims or {'oid': USER, 'tid': TENANT, 'aud': CLIENT,
                                'iss': 'https://login.microsoftonline.com/' + TENANT + '/v2.0',
                                'exp': time.time() + 600, 'name': 'Mubz'}
    def initiate_auth_code_flow(self, **kwargs):
        return {'auth_uri': 'https://login.microsoftonline.com/' + TENANT + '/authorize',
                'state': 'one-use-state', 'nonce': 'provider-nonce'}
    def acquire_token_by_auth_code_flow(self, flow, response):
        if response.get('state') != flow['state']:
            raise ValueError('state mismatch')
        return {'id_token_claims': self.claims, 'access_token': 'never-persist-this-token'}


class StagingLoginTests(unittest.TestCase):
    def make_service(self, folder, claims=None, clock=time.time):
        return staging_login.LoginService(Path(folder) / 'web-sessions.db', ENV,
                                          client_factory=lambda: Provider(claims), clock=clock)

    def test_login_is_explicitly_scoped_to_the_dedicated_staging_app(self):
        self.assertTrue(staging_login.enabled(ENV))
        self.assertFalse(staging_login.enabled({**ENV, 'CONTAINER_APP_NAME': 'original-hermes'}))
        self.assertFalse(staging_login.enabled({**ENV, 'MPA_LOGIN_ENABLED': '0'}))

    def test_session_is_opaque_hashed_on_disk_and_revocable(self):
        with tempfile.TemporaryDirectory() as folder:
            service = self.make_service(folder)
            flow_id, url = service.begin('test-client')
            token = service.complete(flow_id, {'state': 'one-use-state', 'code': 'private-code'})
            self.assertEqual(service.user(token), 'Mubz')
            with sqlite3.connect(service.database) as db:
                records = db.execute('SELECT * FROM web_sessions').fetchall()
            self.assertNotIn(token, str(records))
            self.assertNotIn('never-persist-this-token', str(records))
            self.assertEqual(Path(service.database).stat().st_mode & 0o777, 0o600)
            service.revoke(token)
            self.assertIsNone(service.user(token))

    def test_flow_is_bound_to_its_cookie_and_is_one_use(self):
        with tempfile.TemporaryDirectory() as folder:
            service = self.make_service(folder)
            flow_id, _ = service.begin('test-client')
            for cookie in ('', 'different-cookie'):
                with self.assertRaises(staging_login.LoginError):
                    service.complete(cookie, {'state': 'one-use-state', 'code': 'private-code'})
            with self.assertRaises(staging_login.LoginError):
                service.complete(flow_id, {'state': 'attacker-state', 'code': 'private-code'})
            with self.assertRaises(staging_login.LoginError):
                service.complete(flow_id, {'state': 'one-use-state', 'code': 'private-code'})

    def test_wrong_user_tenant_audience_issuer_or_expired_claims_cannot_create_session(self):
        for field, value in [('oid', CLIENT), ('tid', CLIENT), ('aud', USER),
                             ('iss', 'https://attacker.example'), ('exp', 1)]:
            with self.subTest(field=field), tempfile.TemporaryDirectory() as folder:
                service = self.make_service(folder, {**Provider().claims, field: value})
                flow_id, _ = service.begin('test-client')
                with self.assertRaises(staging_login.LoginError):
                    service.complete(flow_id, {'state': 'one-use-state', 'code': 'private-code'})
                with sqlite3.connect(service.database) as db:
                    self.assertEqual(db.execute('SELECT count(*) FROM web_sessions').fetchone()[0], 0)

    def test_expired_flows_and_sessions_are_rejected(self):
        now = [time.time()]
        with tempfile.TemporaryDirectory() as folder:
            service = self.make_service(folder, clock=lambda: now[0])
            flow_id, _ = service.begin('test-client')
            now[0] += 601
            with self.assertRaises(staging_login.LoginError):
                service.complete(flow_id, {'state': 'one-use-state', 'code': 'private-code'})
            flow_id, _ = service.begin('test-client')
            service.client_factory = lambda: Provider({**Provider().claims, 'exp': now[0] + 600})
            # Use a newly minted flow with the provider's updated clock.
            flow_id, _ = service.begin('test-client')
            token = service.complete(flow_id, {'state': 'one-use-state', 'code': 'private-code'})
            now[0] += 8 * 3600 + 1
            self.assertIsNone(service.user(token))

    def test_pending_flows_are_bounded_per_client(self):
        with tempfile.TemporaryDirectory() as folder:
            service = self.make_service(folder)
            for _ in range(5):
                service.begin('test-client')
            with self.assertRaises(staging_login.LoginError):
                service.begin('test-client')
