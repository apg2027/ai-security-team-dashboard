import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock
import yaml

from azure_vertex_identity import identity_token
from staging_agents import export_agents, apply_agents


class StagingAgentsTests(unittest.TestCase):
    def test_vertex_profiles_explicitly_reference_only_the_staging_credential_file(self):
        from staging_agents import configure_vertex_sources
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);home=root/'hermes';credential=root/'staging-wif.json'
            credential.write_text('{"type":"external_account"}')
            for profile,provider in [('default','vertex'),('dev','vertex'),('cv-adapter','openai-codex')]:
                folder=home if profile=='default' else home/'profiles'/profile
                folder.mkdir(parents=True)
                (folder/'config.yaml').write_text(yaml.safe_dump({'model':{'provider':provider,'default':'unchanged'}}))
                (folder/'.env').write_text('KEEP_SETTING=preserved\n')
            configure_vertex_sources(home,str(credential))
            for folder in (home,home/'profiles/dev'):
                text=(folder/'.env').read_text()
                self.assertIn('KEEP_SETTING=preserved',text)
                self.assertIn('GOOGLE_APPLICATION_CREDENTIALS='+json.dumps(str(credential)),text)
                self.assertIn('VERTEX_CREDENTIALS_PATH='+json.dumps(str(credential)),text)
                self.assertEqual(yaml.safe_load((folder/'config.yaml').read_text())['model']['default'],'unchanged')
            self.assertEqual((home/'profiles/cv-adapter/.env').read_text(),'KEEP_SETTING=preserved\n')
            before=(home/'profiles/dev/.env').read_text()
            configure_vertex_sources(home,str(credential))
            self.assertEqual((home/'profiles/dev/.env').read_text(),before)

    def test_import_matches_models_and_identity_without_copying_credentials_or_channels(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, target = root / 'source', root / 'staging'
            source.mkdir()
            target.mkdir()
            (source / 'config.yaml').write_text(yaml.safe_dump({
                'model': {'provider': 'vertex', 'default': 'configured-model', 'api_key': 'local-secret'},
                'platforms': {'telegram': {'enabled': True, 'token': 'bot-secret'}},
                'hooks': {'local-command': '/Users/me/do-something'},
                'secrets': {'command': 'local-secret-reader'},
                'fallback_providers': [{'provider': 'openai-codex', 'model': 'fallback-model', 'api_key': 'secret'}],
            }))
            (source / 'SOUL.md').write_text('Your name is Atlas.\n')
            (source / 'auth.json').write_text('{"local-token":"do-not-copy"}')
            (source / '.env').write_text('TELEGRAM_BOT_TOKEN=do-not-copy')
            specialist = source / 'profiles' / 'cv-adapter'
            specialist.mkdir(parents=True)
            (specialist / 'config.yaml').write_text('model: {provider: openai-codex, default: gpt-test}')
            (specialist / 'SOUL.md').write_text('Your name is CV Adapter.')
            (specialist / 'profile.yaml').write_text('display_name: CV Adapter\ndescription: CV drafts\nsecret: do-not-copy')
            (target / 'auth.json').write_text('{"staging-token":"preserve"}')
            bundle = export_agents(source)
            self.assertNotIn('local-secret', json.dumps(bundle))
            path = root / 'agents.json'
            path.write_text(json.dumps(bundle))
            self.assertEqual(apply_agents(target, path), 2)
            self.assertEqual(json.loads((target / 'auth.json').read_text()), {'staging-token': 'preserve'})
            config = yaml.safe_load((target / 'config.yaml').read_text())
            self.assertEqual(config['model']['default'], 'configured-model')
            self.assertEqual(config['fallback_providers'][0]['model'], 'fallback-model')
            self.assertEqual(set(config['platforms']), {'api_server'})
            self.assertNotIn('secrets', config)
            self.assertNotIn('hooks', config)
            self.assertFalse((target / '.env').exists())
            self.assertEqual((target / 'SOUL.md').read_text(), 'Your name is Atlas.\n')
            imported = target / 'profiles' / 'cv-adapter'
            self.assertEqual(yaml.safe_load((imported / 'config.yaml').read_text())['model']['provider'], 'openai-codex')
            self.assertEqual(yaml.safe_load((imported / 'profile.yaml').read_text()),
                             {'display_name': 'CV Adapter', 'description': 'CV drafts'})
            self.assertFalse((imported / 'auth.json').exists())
            # Rebooting the same bundle preserves subsequent staging model edits.
            (target / 'config.yaml').write_text('model: {default: staging-edit}')
            self.assertEqual(apply_agents(target, path), 0)
            self.assertIn('staging-edit', (target / 'config.yaml').read_text())

    def test_metadata_endpoint_must_be_local_before_sending_identity_header(self):
        opener = Mock()
        with self.assertRaises(ValueError):
            identity_token({'IDENTITY_ENDPOINT': 'https://outside.example/token'}, opener)
        opener.assert_not_called()

    def test_identity_helper_uses_the_approved_client_and_only_returns_a_token_to_google(self):
        response = io.BytesIO(b'{"access_token":"test-jwt"}')
        opener = Mock(return_value=response)
        result = identity_token({'IDENTITY_ENDPOINT': 'http://localhost:123/token',
                                 'IDENTITY_HEADER': 'private-header', 'AZURE_CLIENT_ID': 'approved-client',
                                 'HERMES_VERTEX_AZURE_RESOURCE': 'api://vertex'}, opener)
        self.assertEqual(result['id_token'], 'test-jwt')
        self.assertNotIn('private-header', json.dumps(result))
        self.assertIn('client_id=approved-client', opener.call_args.args[0].full_url)
