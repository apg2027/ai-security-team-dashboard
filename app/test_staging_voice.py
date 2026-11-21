"""Staging voice configuration, persistence, cloud scenario selection, and fallback tests."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import server


class StagingVoiceTests(unittest.TestCase):
    def setUp(self):
        self._orig_el_native = dict(server._EL_KEY_NATIVE)
        self.addCleanup(lambda: server._EL_KEY_NATIVE.update(self._orig_el_native))

    def test_state_path_uses_data_dir_when_jmc_data_dir_is_set(self):
        with tempfile.TemporaryDirectory() as directory:
            data_dir = Path(directory) / 'dashboard'
            data_dir.mkdir()
            with mock.patch.dict(os.environ, {'JMC_DATA_DIR': str(data_dir), 'MPA_RUNTIME': ''}), \
                    mock.patch.object(server, 'DATA_DIR', data_dir):
                target = server._state_path('voice-config.json')
            self.assertEqual(target, data_dir / 'voice-config.json')
            self.assertTrue(target.is_file())
            self.assertEqual(json.loads(target.read_text(encoding='utf-8'))['scenario'],
                             json.loads((server.PROJECT_DIR / 'voice-config.json').read_text(encoding='utf-8'))['scenario'])

    def test_read_el_key_accepts_env_and_respects_deliberate_removal_and_resave(self):
        with tempfile.TemporaryDirectory() as directory:
            key_path = Path(directory) / '.jarvis-secrets' / 'elevenlabs.key'
            server._EL_KEY_NATIVE.update({'key': None, 'cleared': False})
            with mock.patch.object(server, 'EL_KEY_PATH', key_path), \
                    mock.patch.dict(os.environ, {'ELEVENLABS_API_KEY': 'staging-el-env-key'}):
                self.assertEqual(server.read_el_key(), 'staging-el-env-key')
                ok, detail = server.save_el_key('')
                self.assertTrue(ok)
                self.assertEqual(detail, 'removed')
                self.assertIsNone(server.read_el_key())
                with mock.patch.object(server, 'validate_el_key', return_value=(True, 'verified')):
                    ok, detail = server.save_el_key('ui-saved-el-key')
                self.assertTrue(ok)
                self.assertEqual(server.read_el_key(), 'ui-saved-el-key')
                self.assertEqual(key_path.read_text(encoding='utf-8'), 'ui-saved-el-key')
                self.assertEqual(key_path.stat().st_mode & 0o777, 0o600)

    def test_cloud_staging_voice_config_selects_available_cloud_engine(self):
        base_cfg = {'scenario': 2, 'el_voice': '', 'local_engine': 'piper', 'speed': 1.0,
                    'auto_greet': False, 'always_listen': False, 'input_mode': 'browser',
                    'interaction_mode': 'manual', 'cast': {}}
        with mock.patch.object(server, 'load_voice_config', return_value=base_cfg), \
                mock.patch.object(server, 'voice_engine_up', return_value=False), \
                mock.patch.object(server, 'voice_installed', return_value=False), \
                mock.patch.object(server, 'el_voices', return_value=[{'id': 'v1', 'name': 'Voice One'}]), \
                mock.patch.dict(os.environ, {'CONTAINER_APP_NAME': 'mpa-dashboard-staging'}):
            # Neither cloud key set -> honest unavailable state with cloud_hosted flag
            with mock.patch.object(server, 'read_el_key', return_value=None), \
                    mock.patch.object(server, '_google_tts_key', return_value=''):
                payload = server.voice_config_payload()
            self.assertEqual(payload['scenario'], 1)
            self.assertFalse(payload['engine_up'])
            self.assertFalse(payload['engine_installed'])
            self.assertTrue(payload['cloud_hosted'])
            self.assertFalse(payload['el_key_present'])
            self.assertFalse(payload['google_key_present'])

            # Only Google TTS key set -> automatically activates Scenario 4 even if stored scenario is 2 or 1
            for stored_scenario in (1, 2, 3, 4):
                with mock.patch.object(server, 'load_voice_config', return_value={**base_cfg, 'scenario': stored_scenario}), \
                        mock.patch.object(server, 'read_el_key', return_value=None), \
                        mock.patch.object(server, '_google_tts_key', return_value='google-tts-key'):
                    payload = server.voice_config_payload()
                self.assertEqual(payload['scenario'], 4, f'stored={stored_scenario}')
                self.assertTrue(payload['google_key_present'])

            # Only ElevenLabs key set -> automatically activates Scenario 2 even if stored scenario is 1 or 4
            for stored_scenario in (1, 4):
                with mock.patch.object(server, 'load_voice_config', return_value={**base_cfg, 'scenario': stored_scenario}), \
                        mock.patch.object(server, 'read_el_key', return_value='el-key'), \
                        mock.patch.object(server, '_google_tts_key', return_value=''):
                    payload = server.voice_config_payload()
                self.assertEqual(payload['scenario'], 2, f'stored={stored_scenario}')
                self.assertTrue(payload['el_key_present'])

    def test_greeting_audio_falls_back_from_elevenlabs_to_google_when_no_local_engine(self):
        fake_clip = Path('/tmp/fake-google-greeting.mp3')
        calls = []

        def fake_build(agent_key, text, engine, force=False):
            calls.append(engine)
            if engine == 'elevenlabs':
                return None, None, 'ElevenLabs failed'
            if engine == 'google':
                return fake_clip, 'google', None
            raise AssertionError('unexpected local fallback')

        with mock.patch.object(server, 'greeting_line', return_value='Hello from Atlas'), \
                mock.patch.object(server, 'voice_config_payload', return_value={'scenario': 2}), \
                mock.patch.object(server, '_google_tts_key', return_value='google-key'), \
                mock.patch.object(server, 'build_greeting', side_effect=fake_build):
            path, engine, text, note = server.greeting_audio('default')
        self.assertEqual(calls, ['elevenlabs', 'google'])
        self.assertEqual(path, fake_clip)
        self.assertEqual(engine, 'google-fallback')
        self.assertEqual(text, 'Hello from Atlas')
        self.assertIn('ElevenLabs failed', note)

    def test_voices_json_includes_google_scenario_confirmation_line(self):
        lines = server.load_voices().get('scenario_lines') or {}
        self.assertIn('4', lines)
        self.assertTrue(lines['4'].strip())


if __name__ == '__main__':
    unittest.main()
