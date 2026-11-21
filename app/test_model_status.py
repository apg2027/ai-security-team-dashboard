import json
import sqlite3
import unittest

from model_status import latest_runtime_model


class RuntimeModelTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.execute('CREATE TABLE sessions (id TEXT, model TEXT, model_config TEXT, started_at REAL, last_activity_at REAL)')

    def add(self, sid='one', model='gemini', provider='vertex', fallback=False, started=1, active=None, metadata=None):
        data = metadata if metadata is not None else json.dumps({'gateway_runtime': {'provider': provider, 'fallback_active': fallback}})
        self.db.execute('INSERT INTO sessions VALUES (?,?,?,?,?)', (sid, model, data, started, active))

    def status(self):
        return latest_runtime_model(self.db, 'gemini', 'vertex')

    def test_no_session_is_unknown(self):
        self.assertIsNone(self.status())

    def test_matching_provider_and_model(self):
        self.add()
        self.assertEqual(self.status()['status'], 'matching')

    def test_explicit_fallback_even_if_model_matches(self):
        self.add(fallback=True)
        self.assertEqual(self.status()['status'], 'fallback')

    def test_model_or_provider_difference_is_not_assumed_fallback(self):
        for field in ({'model': 'gpt'}, {'provider': 'other'}):
            with self.subTest(field=field):
                self.db.execute('DELETE FROM sessions')
                self.add(**field)
                self.assertEqual(self.status()['status'], 'different')
                self.assertFalse(self.status()['isFallback'])

    def test_resumed_session_activity_beats_newer_creation(self):
        self.add(sid='resumed', started=1, active=30, model='gpt', fallback=True)
        self.add(sid='newer', started=20, active=21)
        self.assertEqual(self.status()['sessionId'], 'resumed')
        self.assertEqual(self.status()['observedAt'], 30)

    def test_malformed_metadata_is_not_presented_as_verified(self):
        for metadata in ('invalid', '[]', '{"gateway_runtime": []}', '{}'):
            with self.subTest(metadata=metadata):
                self.db.execute('DELETE FROM sessions')
                self.add(metadata=metadata)
                self.assertEqual(self.status()['status'], 'unverified')


if __name__ == '__main__':
    unittest.main()
