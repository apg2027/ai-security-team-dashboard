import importlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import development


class WorkspaceTests(unittest.TestCase):
    def test_idempotent_isolated_and_dirty_close(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / 'repo'
            repo.mkdir()
            subprocess.run(['git', 'init', '-q', str(repo)], check=True)
            (repo / 'app').mkdir()
            (repo / 'app' / 'server.py').write_text('print("hello")\n')
            subprocess.run(['git', 'add', '.'], cwd=repo, check=True)
            subprocess.run(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'base'], cwd=repo, check=True)
            old_root, old_state = development.ROOT, development.STATE
            development.ROOT, development.STATE = repo, Path(tmp) / 'state'
            try:
                detail = lambda card: {'task': {'id': card, 'assignee': 'dev', 'title': 'Fix UI'}}
                with mock.patch.object(development, '_hermes'):
                    a = development.execute({'id': 'one', 'action': 'open'}, '/bin/false', detail)
                    again = development.execute({'id': 'one', 'action': 'open'}, '/bin/false', detail)
                    b = development.execute({'id': 'two', 'action': 'open'}, '/bin/false', detail)
                self.assertEqual(a['path'], again['path'])
                self.assertNotEqual(a['path'], b['path'])
                (Path(a['path']) / 'scratch').write_text('save me')
                with self.assertRaisesRegex(development.DevelopmentError, 'Uncommitted'):
                    development.execute({'id': 'one', 'action': 'close'}, '/bin/false', detail)
                self.assertTrue((Path(a['path']) / 'scratch').exists())
                (Path(a['path']) / 'scratch').unlink()
                with mock.patch.object(development, '_hermes'):
                    closed = development.execute({'id': 'one', 'action': 'close'}, '/bin/false', detail)
                    reopened = development.execute({'id': 'one', 'action': 'open'}, '/bin/false', detail)
                self.assertEqual(closed['workspace_state'], 'closed')
                self.assertEqual(reopened['path'], a['path'])
            finally:
                development.ROOT, development.STATE = old_root, old_state


if __name__ == '__main__':
    unittest.main()
