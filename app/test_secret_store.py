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

    def test_vault_identity_override_does_not_change_other_resource_identity(self):
        from urllib.parse import parse_qs, urlsplit
        routes={'http://localhost:42356/msi/token':(200,{'access_token':'tok','expires_on':'9999999999'})}
        with mock.patch.dict(os.environ,{'AZURE_CLIENT_ID':'vertex-identity','SCYLAX_KEY_VAULT_CLIENT_ID':'connector-identity'}), self.serve(routes):
            s._managed_identity_token()
            s._managed_identity_token('https://graph.microsoft.com')
            self.assertEqual(os.environ['AZURE_CLIENT_ID'],'vertex-identity')
        clients=[parse_qs(urlsplit(url).query).get('client_id') for url,_ in self.calls]
        self.assertEqual(clients,[['connector-identity'],['vertex-identity']])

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

    def test_how_to_store_degrades_gracefully_when_key_vault_is_unset_or_invalid(self):
        with mock.patch.dict(os.environ, {'SCYLAX_SECRETS': '', 'SCYLAX_KEY_VAULT': ''}), \
                mock.patch.object(s.sys, 'platform', 'linux'):
            guidance = s.how_to_store('scylax-azure-devops', 'org')
            self.assertIn('SCYLAX_KEY_VAULT', guidance)
            self.assertIn('Key Vault Secrets User', guidance)
            self.assertIn('scylax-azure-devops--org', guidance)
            self.assertFalse(s.exists('scylax-azure-devops', 'org'))
            with self.assertRaises(s.SecretError):
                s.get('scylax-azure-devops', 'org')
        with mock.patch.dict(os.environ, {'SCYLAX_SECRETS': '', 'SCYLAX_KEY_VAULT': 'bad name!'}), \
                mock.patch.object(s.sys, 'platform', 'linux'):
            self.assertIn('not a valid Key Vault name', s.how_to_store('scylax-azure-devops', 'org'))
        with mock.patch.dict(os.environ, {'SCYLAX_SECRETS': 'unknown-store'}):
            self.assertIn('Unknown secret store', s.how_to_store('scylax-azure-devops', 'org'))


class HashiCorpVaultTest(unittest.TestCase):
    ENV = {'SCYLAX_SECRETS': 'hashicorp-vault', 'VAULT_ADDR': 'http://localhost:8220', 'VAULT_TOKEN': 'tok-123',
           'SCYLAX_VAULT_MOUNT': '', 'SCYLAX_VAULT_PATH': '', 'VAULT_NAMESPACE': ''}

    def setUp(self):
        p = mock.patch.dict(os.environ, self.ENV); p.start(); self.addCleanup(p.stop)
        self.calls = []

    def serve(self, routes):
        def opened(request):
            self.calls.append((request.full_url, dict(request.header_items())))
            for suffix, (code, body) in routes.items():
                if request.full_url.endswith(suffix):
                    if code != 200:
                        raise urllib.error.HTTPError(request.full_url, code, 'err', {}, io.BytesIO(b'{}'))
                    return io.BytesIO(json.dumps(body).encode())
            raise AssertionError('unexpected ' + request.full_url)
        return mock.patch.object(s, '_hcv_open', side_effect=opened)

    def test_get_reads_the_value_field_with_the_token(self):
        routes = {'/v1/secret/data/scylax/scylax-microsoft-security/app-id': (200, {'data': {'data': {'value': SECRET}}})}
        with self.serve(routes):
            self.assertEqual(s.get('scylax-microsoft-security', 'app-id'), SECRET)
        self.assertEqual(self.calls[0][1].get('X-vault-token'), 'tok-123')

    def test_exists_uses_metadata_never_the_value(self):
        routes = {'/v1/secret/metadata/scylax/scylax-microsoft-security/app-id': (200, {'data': {'current_version': 1}})}
        with self.serve(routes):
            self.assertTrue(s.exists('scylax-microsoft-security', 'app-id'))
        self.assertIn('/metadata/', self.calls[0][0])

    def test_missing_says_how_to_store_it_without_a_value(self):
        routes = {'/data/scylax/scylax-microsoft-security/app-id': (404, None),
                  '/metadata/scylax/scylax-microsoft-security/app-id': (404, None)}
        with self.serve(routes):
            self.assertFalse(s.exists('scylax-microsoft-security', 'app-id'))
            with self.assertRaises(s.SecretError) as caught:
                s.get('scylax-microsoft-security', 'app-id')
        self.assertIn('vault kv put -mount=secret scylax/scylax-microsoft-security/app-id value=-', str(caught.exception))
        self.assertNotIn('tok-123', str(caught.exception))

    def test_refused_sealed_and_redirect_are_clear_errors_without_the_token(self):
        for code, words in ((403, 'refused'), (503, 'sealed'), (307, 'redirected'), (500, '500')):
            with self.serve({'/data/scylax/a/b': (code, None)}), self.assertRaises(s.SecretError) as caught:
                s.get('a', 'b')
            self.assertIn(words, str(caught.exception))
            self.assertNotIn('tok-123', str(caught.exception))

    def test_a_secret_without_a_string_value_counts_as_missing(self):
        with self.serve({'/data/scylax/a/b': (200, {'data': {'data': {'value': {'x': 1}}}})}), self.assertRaises(s.SecretError):
            s.get('a', 'b')

    def test_custom_mount_path_and_namespace(self):
        env = {'SCYLAX_VAULT_MOUNT': 'kv', 'SCYLAX_VAULT_PATH': 'team/scylax', 'VAULT_NAMESPACE': 'ns1'}
        with mock.patch.dict(os.environ, env), self.serve({'/v1/kv/data/team/scylax/a/b': (200, {'data': {'data': {'value': SECRET}}})}):
            self.assertEqual(s.get('a', 'b'), SECRET)
        self.assertEqual(self.calls[0][1].get('X-vault-namespace'), 'ns1')
        for bad in ({'SCYLAX_VAULT_MOUNT': '../x'}, {'SCYLAX_VAULT_PATH': 'a/../b'}, {'SCYLAX_VAULT_PATH': '/'}):
            with mock.patch.dict(os.environ, bad), self.assertRaises(s.SecretError):
                s.get('a', 'b')

    def test_the_token_never_goes_over_plain_http_to_another_host(self):
        for addr in ('http://vault.example.com:8200', 'ftp://localhost', 'localhost:8220', '', 'http://localhost/x'):
            with mock.patch.dict(os.environ, {'VAULT_ADDR': addr}), self.assertRaises(s.SecretError):
                s.get('a', 'b')
        for addr in ('https://vault.example.com:8200', 'http://127.0.0.1:8200'):
            with mock.patch.dict(os.environ, {'VAULT_ADDR': addr}), self.serve({'/metadata/scylax/a/b': (404, None)}):
                self.assertFalse(s.exists('a', 'b'))

    def test_token_file_is_used_when_no_env_token(self):
        opened = mock.mock_open(read_data='file-token\n')
        with mock.patch.dict(os.environ, {'VAULT_TOKEN': ''}), mock.patch('builtins.open', opened), \
                self.serve({'/data/scylax/a/b': (200, {'data': {'data': {'value': SECRET}}})}):
            self.assertEqual(s.get('a', 'b'), SECRET)
        self.assertEqual(self.calls[0][1].get('X-vault-token'), 'file-token')
        with mock.patch.dict(os.environ, {'VAULT_TOKEN': ''}), mock.patch('builtins.open', side_effect=OSError), \
                self.assertRaises(s.SecretError) as caught:
            s.get('a', 'b')
        self.assertIn('No Vault token', str(caught.exception))

    def test_the_apps_own_token_file_is_preferred_over_the_owners_login(self):
        seen = []
        real = mock.mock_open(read_data='app-token\n')

        def opening(path, *args, **kwargs):
            seen.append(path)
            return real(path, *args, **kwargs)
        with mock.patch.dict(os.environ, {'VAULT_TOKEN': '', 'SCYLAX_VAULT_TOKEN_FILE': '~/.scylax/vault-token'}), \
                mock.patch('builtins.open', side_effect=opening), \
                self.serve({'/data/scylax/a/b': (200, {'data': {'data': {'value': SECRET}}})}):
            s.get('a', 'b')
        self.assertTrue(seen[0].endswith('/.scylax/vault-token'))
        self.assertEqual(self.calls[0][1].get('X-vault-token'), 'app-token')

    def test_redirects_are_not_followed(self):
        handler = s._NoRedirect()
        self.assertIsNone(handler.redirect_request(mock.Mock(), None, 307, 'x', {}, 'http://evil.example/'))


if __name__ == '__main__':
    unittest.main()
