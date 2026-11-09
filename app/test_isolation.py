"""Keeps a test module's writes out of the real backups folder. Used from setUpModule."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import resource_files


def isolate_backups():
    folder = tempfile.TemporaryDirectory()
    unittest.addModuleCleanup(folder.cleanup)
    patcher = mock.patch.object(resource_files, "BACKUPS", Path(folder.name))
    patcher.start()
    unittest.addModuleCleanup(patcher.stop)
