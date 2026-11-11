"""secret_store: one interface over the Keychain and Azure Key Vault; values never leak into messages."""
import io
import json
import os
import subprocess
import unittest
import urllib.error
from unittest import mock

import secret_store as s

SECRET = 'pat-value-should-never-appear'


def done(code=0, out=''):
    return subprocess.CompletedProcess([], code, out, '')


class BackendTest(unittest.TestCase):
    def test_choice(self):
        with mock.patch.dict(os.environ, {'SCYLAX_SECRETS': '', 'SCYLAX_KEY_VAULT': ''}), mock.patch.object(s.sys, 'platform', 'darwin'):
            self.assertEqual(s.backend(), 'keychain')
        with mock.patch.dict(os.environ, {'SCYLAX_SECRETS': '', 'SCYLAX_KEY_VAULT': 'scylax-kv'}):
            self.assertEqual(s.backend(), 'azure-keyvault')
        with mock.patch.dict(os.environ, {'SCYLAX_SECRETS': 'vault9'}), self.assertRaises(s.SecretError):
            s.backend()

    def test_names_are_checked_and_mapped_for_key_vault(self):
        self.assertEqual(s.keyvault_name('scylax-azure-devops', 'devsecopslabz'), 'scylax-azure-devops--devsecopslabz')
        self.assertEqual(s.keyvault_name('a.b', 'c_d'), 'a-b--c-d')
        for bad in ('', '../x', 'a b', '-x'):
            with self.assertRaises(s.SecretError):
                s.get(bad, 'acct')


class KeychainTest(unittest.TestCase):
    def setUp(self):
        p = mock.patch.dict(os.environ, {'SCYLAX_SECRETS': 'keychain'}); p.start(); self.addCleanup(p.stop)

    def test_get_and_exists(self):
        with mock.patch.object(s.subprocess, 'run', return_value=done(0, SECRET + '\n')) as run:
            self.assertEqual(s.get('scylax-azure-devops', 'org'), SECRET)
            self.assertEqual(run.call_args[0][0][-1], '-w')
        with mock.patch.object(s.subprocess, 'run', return_value=done(0)) as run:
            self.assertTrue(s.exists('scylax-azure-devops', 'org'))
            self.assertNotIn('-w', run.call_args[0][0])  # checking never reads the value

    def test_missing_secret_says_how_to_store_it(self):
        with mock.patch.object(s.subprocess, 'run', return_value=done(44)):
            with self.assertRaises(s.SecretError) as caught:
                s.get('scylax-azure-devops', 'org')
            self.assertIn('security add-generic-password -U -s scylax-azure-devops -a org -w', str(caught.exception))
            self.assertFalse(s.exists('scylax-azure-devops', 'org'))


class KeyVaultTest(unittest.TestCase):
    def setUp(self):
        env = {'SCYLAX_SECRETS': 'azure-keyvault', 'SCYLAX_KEY_VAULT': 'scylax-kv',
               'IDENTITY_ENDPOINT': 'http://localhost:42356/msi/token', 'IDENTITY_HEADER': 'hdr'}
        p = mock.patch.dict(os.environ, env); p.start(); self.addCleanup(p.stop)
        s._token.update(value=None, expires=0)
        self.calls = []

    def serve(self, routes):
        def urlopen(request, timeout=0):
            url = request.full_url
            self.calls.append((url, dict(request.header_items())))
            for prefix, (code, body) in routes.items():
                if url.startswith(prefix):
                    if code != 200:
                        raise urllib.error.HTTPError(url, code, 'err', {}, io.BytesIO(b'{}'))
                    return io.BytesIO(json.dumps(body).encode())
            raise AssertionError('unexpected ' + url)
        return mock.patch.object(s.urllib.request, 'urlopen', side_effect=urlopen)

    def test_managed_identity_token_then_secret(self):
        routes = {'http://localhost:42356/msi/token': (200, {'access_token': 'tok', 'expires_on': '9999999999'}),
                  'https://scylax-kv.vault.azure.net/secrets/scylax-azure-devops--org/versions': (200, {'value': [{'id': 'v1'}]}),
                  'https://scylax-kv.vault.azure.net/secrets/scylax-azure-devops--org': (200, {'value': SECRET})}
        with self.serve(routes):
            self.assertTrue(s.exists('scylax-azure-devops', 'org'))
            self.assertEqual(s.get('scylax-azure-devops', 'org'), SECRET)
        token_calls = [c for c in self.calls if 'msi' in c[0]]
        self.assertEqual(len(token_calls), 1)  # the access token is reused
        self.assertEqual(token_calls[0][1].get('X-identity-header'), 'hdr')
        vault_calls = [c for c in self.calls if c[0].startswith('https://scylax-kv.vault.azure.net')]
        self.assertTrue(all('api-version=7.4' in u and h.get('Authorization') == 'Bearer tok' for u, h in vault_calls))

    def test_missing_and_forbidden(self):
        routes = {'http://localhost:42356/msi/token': (200, {'access_token': 'tok', 'expires_on': '9999999999'}),
                  'https://scylax-kv.vault.azure.net/secrets/scylax-azure-devops--org/versions': (404, None),
                  'https://scylax-kv.vault.azure.net/secrets/scylax-azure-devops--org': (404, None),
                  'https://scylax-kv.vault.azure.net/secrets/other--org': (403, None)}
        with self.serve(routes):
            self.assertFalse(s.exists('scylax-azure-devops', 'org'))
            with self.assertRaises(s.SecretError) as caught:
                s.get('scylax-azure-devops', 'org')
            self.assertIn('az keyvault secret set --vault-name scylax-kv --name scylax-azure-devops--org --file /dev/stdin',
                          str(caught.exception))
            with self.assertRaises(s.SecretError) as caught:
                s.get('other', 'org')
            self.assertIn('Key Vault Secrets User', str(caught.exception))

    def test_bad_vault_name_is_refused(self):
        with mock.patch.dict(os.environ, {'SCYLAX_KEY_VAULT': 'bad name!'}), self.assertRaises(s.SecretError):
            s.get('scylax-azure-devops', 'org')


if __name__ == '__main__':
    unittest.main()
