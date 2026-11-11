"""Reads may reuse a recent account list; anything that changes data must still ask Composio."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import connection_actions as actions
import connections as c

CATALOG = {"gmail": [{"id": "ca_main", "status": "ACTIVE", "alias": "Main"}]}
SETTINGS = {"gmail": {"account": "ca_main", "agents": ["default"]}}


class ConnectionReadCacheTests(unittest.TestCase):
    def setUp(self):
        actions._SCHEMAS.clear()  # each test starts without cached action schemas
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.config = Path(folder.name) / "connections.json"
        self.spawned = []
        for patch in (mock.patch.object(c, "CONFIG", self.config),
                      mock.patch.object(c, "load", return_value=SETTINGS),
                      mock.patch.object(c, "run", side_effect=self.composio)):
            patch.start()
            self.addCleanup(patch.stop)
        c.CACHE.update(at=0, accounts={}, error=None, signed_in=False)

    def composio(self, args, **_):
        self.spawned.append(args[0] if args[0] != "connections" else "list")
        if args[0] == "whoami":
            return {"id": "me"}
        if args[0] == "connections":
            return CATALOG
        if "--get-schema" in args:
            return {"inputSchema": {"required": []}}
        return {"data": "result"}

    def test_a_read_action_launches_composio_for_the_list_once_then_not_at_all(self):
        body = {"provider": "gmail", "slug": "GMAIL_FETCH_EMAILS", "arguments": {}}
        actions.execute_read(body, "default")
        self.assertEqual(self.spawned, ["whoami", "list", "execute", "execute"])
        self.spawned.clear()
        actions.execute_read(body, "default")
        self.assertEqual(self.spawned, ["execute"], "a recent list needs no account check, and the schema is remembered")

    def test_the_recent_list_is_private_and_expires(self):
        c.accounts(True)
        recent = self.config.with_name("connection-accounts-recent.json")
        self.assertEqual(recent.stat().st_mode & 0o777, 0o600)
        saved = json.loads(recent.read_text())
        saved["at"] -= c.READ_ACCOUNTS_SECONDS + 1
        recent.write_text(json.dumps(saved))
        self.spawned.clear()
        c.accounts_for_read()
        self.assertEqual(self.spawned, ["whoami", "list"])

    def test_changes_always_check_the_account_fresh(self):
        c.accounts(True)
        self.spawned.clear()
        actions.connection("gmail", "default")
        self.assertEqual(self.spawned, ["whoami", "list"])

    def test_a_recent_list_that_misses_the_account_is_confirmed_before_refusing(self):
        recent = self.config.with_name("connection-accounts-recent.json")
        stale = {"gmail": [{"id": "ca_main", "status": "EXPIRED", "alias": "Main"}]}
        recent.write_text(json.dumps({"at": __import__("time").time(), "accounts": stale}))
        self.assertEqual(actions.read_connection("gmail", "default")["account"], "ca_main")
        self.assertEqual(self.spawned, ["whoami", "list"])

    def test_forgetting_clears_the_shared_list(self):
        c.accounts(True)
        c.forget_recent_accounts()
        self.assertFalse(self.config.with_name("connection-accounts-recent.json").exists())


if __name__ == "__main__":
    unittest.main()
