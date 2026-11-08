"""Jev routing: thresholds, sticky chats, key handling and the HTTP layer. No network."""
import io
import json
import os
import sys
import tempfile
import time
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import jev  # noqa: E402

LIGHT = {"name": "google/gemini-flash", "provider": "openrouter"}
STRONG = {"name": "anthropic/claude-opus", "provider": "openrouter"}


class JevTestBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.patches = [mock.patch.object(jev, "DATA_DIR", root / "data"),
                        mock.patch.object(jev, "DB_PATH", root / "data" / "jev.db"),
                        mock.patch.object(jev, "KEY", root / "secrets" / "jev.key")]
        for p in self.patches:
            p.start()
        self.agents = [{"key": "default", "provider": "openrouter", "model": LIGHT["name"]},
                       {"key": "dev", "provider": "openrouter", "model": STRONG["name"]},
                       {"key": "research", "provider": "anthropic", "model": "claude-sonnet"}]
        self.convs = {"default": "s-default", "dev": "s-dev"}
        jev.set_roster(lambda: self.agents, lambda k: self.convs.get(k))

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()

    def enable(self, auto=False):
        jev.KEY.parent.mkdir(parents=True, exist_ok=True)
        jev.KEY.write_text("sk-or-test")
        jev._save_settings({"jev_enabled": "1", "jev_light": json.dumps(LIGHT), "jev_strong": json.dumps(STRONG),
                            "jev_auto": "1" if auto else "0", "jev_provider": "openrouter"})

    def answer(self, choice, conf):
        return mock.patch.object(jev, "decide", return_value=({"tier": {"choice": choice, "confidence": conf}}, 0.0001))


class RoutingTest(JevTestBase):
    def test_off_by_default(self):
        self.assertIsNone(jev.ready())
        self.assertIsNone(jev.route_for("default", "s-default", "hi", source=jev.SOURCE, provider="openrouter"))

    def test_light_needs_80_percent(self):
        self.enable()
        with self.answer("light", 0.8):
            self.assertEqual(jev.route_for("default", "c1", "hi", source=jev.SOURCE, provider="openrouter")["tier"], "light")
        with self.answer("light", 0.79):
            r = jev.route_for("default", "c2", "hi", source=jev.SOURCE, provider="openrouter")
        self.assertEqual((r["tier"], r["name"], r["provider"], r["by"]), ("strong", STRONG["name"], "openrouter", "jev"))

    def test_other_provider_and_unassigned_pair_are_never_routed(self):
        self.enable()
        with self.answer("light", 0.99):
            self.assertIsNone(jev.route_for("research", "c", "hi", source=jev.SOURCE, provider="anthropic"))
            self.agents[1]["model"] = "something-else"
            self.assertIsNone(jev.route_for("default", "c", "hi", source=jev.SOURCE, provider="openrouter"))

    def test_jev_unreachable_falls_back_to_agent_model(self):
        self.enable()
        with mock.patch.object(jev, "decide", side_effect=jev.JevError("down")):
            self.assertIsNone(jev.route_for("default", "c", "hi", source=jev.SOURCE, provider="openrouter"))
        row = jev._query("SELECT tier FROM jev_log")[-1]
        self.assertEqual(row["tier"], "unavailable")

    def test_sticky_light_escalates_once_at_70_and_stays_strong(self):
        self.enable()
        jev.record("default", "c", {"tier": "light", "name": LIGHT["name"], "provider": "openrouter", "by": "jev"})
        with self.answer("strong", 0.69):
            self.assertEqual(jev.route_for("default", "c", "x", source=jev.SOURCE, provider="openrouter")["tier"], "light")
        with self.answer("strong", 0.7):
            r = jev.route_for("default", "c", "x", source=jev.SOURCE, provider="openrouter")
        self.assertEqual((r["tier"], r["by"]), ("strong", "escalated"))
        jev.record("default", "c", r)
        with self.answer("light", 0.99) as decide:
            self.assertEqual(jev.route_for("default", "c", "x", source=jev.SOURCE, provider="openrouter")["tier"], "strong")
            decide.assert_not_called()

    def test_idle_chat_is_routed_fresh(self):
        self.enable()
        jev.record("default", "c", {"tier": "strong", "name": STRONG["name"], "provider": "openrouter", "by": "jev"})
        jev._execute("UPDATE jev_routes SET last=?", (time.time() - jev.ROUTE_IDLE - 5,))
        with self.answer("light", 0.95):
            self.assertEqual(jev.route_for("default", "c", "x", source=jev.SOURCE, provider="openrouter")["tier"], "light")

    def test_owner_strong_override(self):
        self.enable()
        jev.post_strong({}, "default", "s-default")
        with self.answer("light", 0.99):
            r = jev.route_for("default", "s-default", "x", source=jev.SOURCE, provider="openrouter")
        self.assertEqual((r["tier"], r["by"]), ("strong", "you"))
        self.assertEqual(jev.state()["routes"]["default"]["by"], "you")


class SettingsTest(JevTestBase):
    def test_enable_validation(self):
        with self.assertRaisesRegex(jev.ApiError, "key first"):
            jev.post_settings({"enabled": True, "light": LIGHT, "strong": STRONG})
        jev.KEY.parent.mkdir(parents=True); jev.KEY.write_text("k")
        with self.assertRaisesRegex(jev.ApiError, "two different"):
            jev.post_settings({"enabled": True, "light": LIGHT, "strong": LIGHT})
        with self.assertRaisesRegex(jev.ApiError, "two different"):
            jev.post_settings({"enabled": True, "light": LIGHT, "strong": dict(STRONG, provider="anthropic")})
        out = jev.post_settings({"enabled": True, "auto": False, "light": LIGHT, "strong": STRONG})
        self.assertTrue(out["enabled"] and out["ready"] and out["ok"])

    def test_auto_pair_from_openrouter_catalog(self):
        catalog = {"data": [
            {"id": LIGHT["name"], "benchmarks": {"artificial_analysis": {"intelligence_index": 40}},
             "pricing": {"prompt": "0.0000001", "completion": "0.0000004"}},
            {"id": STRONG["name"], "benchmarks": {"artificial_analysis": {"intelligence_index": 70}},
             "pricing": {"prompt": "0.000015", "completion": "0.000075"}}]}
        resp = mock.MagicMock()
        resp.__enter__.return_value.read.return_value = json.dumps(catalog).encode()
        with mock.patch.object(jev.urllib.request, "urlopen", return_value=resp):
            d = jev.discover(refresh=True)
        self.assertEqual(d["suggested"]["light"], LIGHT)
        self.assertEqual(d["suggested"]["strong"], STRONG)

    def test_key_saved_mode_600_and_removed_when_empty(self):
        ok = mock.MagicMock(); ok.read.return_value = b"{}"
        with mock.patch.object(jev.urllib.request, "urlopen", return_value=ok) as urlopen:
            self.assertEqual(jev.save_key("sk-or-abc"), "openrouter")
        self.assertIn("openrouter.ai", urlopen.call_args[0][0].full_url)
        self.assertEqual(oct(os.stat(jev.KEY).st_mode & 0o777), "0o600")
        self.assertEqual(jev.key(), "sk-or-abc")
        jev.save_key("")
        self.assertFalse(jev.KEY.exists())

    def test_rejected_key_is_not_saved(self):
        def refuse(*a, **k):
            raise urllib.error.HTTPError("u", 401, "no", {}, io.BytesIO(b""))
        with mock.patch.object(jev.urllib.request, "urlopen", side_effect=refuse):
            with self.assertRaisesRegex(jev.JevError, "accepted"):
                jev.save_key("bad")
        self.assertFalse(jev.KEY.exists())


class FakeReq:
    def __init__(self, body=b"{}", headers=None):
        self.body, self.headers, self.sent = body, {"Host": "127.0.0.1:8899", **(headers or {})}, None

    def _read_body(self):
        return self.body, None

    def _send(self, status, payload):
        self.sent = (status, payload)


class HttpTest(JevTestBase):
    def test_get_state_never_contains_key(self):
        self.enable()
        req = FakeReq()
        jev.handle(req, "GET", "/api/jev")
        self.assertEqual(req.sent[0], 200)
        self.assertNotIn("sk-or-test", json.dumps(req.sent[1]))
        self.assertTrue(req.sent[1]["keySet"])

    def test_cross_origin_post_refused(self):
        req = FakeReq(headers={"Origin": "https://evil.example"})
        jev.handle(req, "POST", "/api/jev/settings")
        self.assertEqual(req.sent[0], 403)

    def test_unknown_routes(self):
        for method, path in (("GET", "/api/jev/key"), ("POST", "/api/jev"), ("POST", "/api/jev/unknown"), ("DELETE", "/api/jev/key")):
            req = FakeReq()
            jev.handle(req, method, path)
            self.assertIn(req.sent[0], (404, 405), (method, path))

    def test_strong_needs_routing_on_and_known_agent(self):
        req = FakeReq(json.dumps({"agent": "dev"}).encode())
        jev.handle(req, "POST", "/api/jev/strong", resolve_agent=lambda k: (k, "s-dev"))
        self.assertEqual(req.sent[0], 400)
        self.enable()
        req = FakeReq(json.dumps({"agent": "nobody"}).encode())
        jev.handle(req, "POST", "/api/jev/strong", resolve_agent=lambda k: None)
        self.assertEqual(req.sent[0], 404)
        req = FakeReq(json.dumps({"agent": "dev"}).encode())
        jev.handle(req, "POST", "/api/jev/strong", resolve_agent=lambda k: (k, "s-dev"))
        self.assertEqual(req.sent[0], 200)
        self.assertEqual(req.sent[1]["routes"]["dev"]["tier"], "strong")


if __name__ == "__main__":
    unittest.main()
