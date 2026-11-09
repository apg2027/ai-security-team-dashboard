"""Calendar selection stays account scoped and requires a complete discovery."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import connections
from test_isolation import isolate_backups


def setUpModule():
    isolate_backups()


class CalendarSelectionTests(unittest.TestCase):
    def test_default_is_primary_and_save_persists_explicit_ids(self):
        with tempfile.TemporaryDirectory() as tmp:
            config = Path(tmp) / 'connections.json'
            config.write_text(json.dumps({'googlecalendar': {'account': 'account-1'}}))
            with (mock.patch.object(connections, 'CONFIG', config),
                  mock.patch.object(connections, 'accounts', return_value={'googlecalendar': [
                      {'id': 'account-1', 'status': 'ACTIVE'}]}),
                  mock.patch.object(connections, 'run', return_value={'successful': True, 'data': {'calendars': [
                      {'id': 'primary', 'summary': 'My calendar', 'primary': True},
                      {'id': 'shared', 'summary': 'Team calendar'}]}}),
                  mock.patch('server.start_comms_refresh') as refresh):
                self.assertEqual(connections.calendar_selection()['calendars'][0]['id'], 'primary')
                saved = connections.save_calendars({'ids': ['primary', 'shared']})
                self.assertEqual([item['id'] for item in saved['calendars']], ['primary', 'shared'])
                self.assertEqual(saved['revision'], 1)
                self.assertEqual(connections.calendar_selection(), saved)
                refresh.assert_called_once_with(force=True)

    def test_incomplete_discovery_cannot_replace_selection(self):
        with tempfile.TemporaryDirectory() as tmp:
            config = Path(tmp) / 'connections.json'
            original = json.dumps({'googlecalendar': {'account': 'account-1'}})
            config.write_text(original)
            with (mock.patch.object(connections, 'CONFIG', config),
                  mock.patch.object(connections, 'accounts', return_value={'googlecalendar': [
                      {'id': 'account-1', 'status': 'ACTIVE'}]}),
                  mock.patch.object(connections, 'run', return_value={'successful': True, 'data': {'calendars': [
                      {'id': 'primary', 'summary': 'Primary'}], 'next_page_token': 'more'}})):
                with self.assertRaises(connections.ConnectionError):
                    connections.save_calendars({'ids': ['primary']})
                self.assertEqual(config.read_text(), original)


if __name__ == '__main__':
    unittest.main()
