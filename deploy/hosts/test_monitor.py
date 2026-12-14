"""Synthetic tests. No privileged hardware, Shipmate credentials or Discord calls."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock

spec = importlib.util.spec_from_file_location("companion", Path(__file__).with_name("shipmate-monitor.py"))
monitor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(monitor)


class CompanionTests(unittest.TestCase):
    def test_smart_fields_only(self):
        data = {"serial_number": "private", "smart_status": {"passed": True},
                "temperature": {"current": 41}, "ata_smart_attributes": {"table": [
                    {"id": 197, "raw": {"value": 2}}, {"id": 198, "raw": {"value": 0}}]}}
        with patch.object(monitor, "command", return_value=Mock(stdout=json.dumps(data))) as cmd:
            batch = monitor.collect({"data1": {"kind": "smart", "device": "/dev/sda"}}, {})
            self.assertEqual(batch["checks"], [{"kind": "smart", "name": "data1", "passed": True,
                                                "celsius": 41, "pending": 2, "uncorrectable": 0}])
            cmd.assert_called_once_with("smartctl", "-n", "standby", "-a", "-j", "/dev/sda")
            cmd.return_value.stdout = "{}"
            self.assertEqual(monitor.collect({"data1": {"kind": "smart", "device": "/dev/sda"}}, {}),
                             {"checks": [], "unavailable": ["data1"]})

    def test_backup_missing_empty_hash_failure_and_marker(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "archive"
            digest, failed = path.with_suffix(".sha256"), path.with_suffix(".failed")
            cfg, cache = {"path": path, "failure": failed}, {}
            self.assertFalse(monitor.backup(cfg, cache)["ok"])
            path.touch()
            self.assertFalse(monitor.backup(cfg, cache)["ok"])
            path.write_bytes(b"content")
            self.assertFalse(monitor.backup(cfg, cache)["verified"])
            cfg["sha256"] = digest
            digest.write_text(hashlib.sha256(b"content").hexdigest() + "  archive")
            self.assertTrue(monitor.backup(cfg, cache)["verified"])
            path.write_bytes(b"bad")
            self.assertFalse(monitor.backup(cfg, cache)["ok"])
            failed.touch()
            self.assertFalse(monitor.backup({"path": path, "failure": failed}, cache)["ok"])

    def test_check_isolation_and_no_redirects(self):
        with patch.object(monitor, "fetch", return_value=(503, None)):
            batch = monitor.collect({"app": {"kind": "endpoint", "url": "http://internal"},
                                     "bad": {"kind": "unknown", "path": "private"}}, {})
            self.assertEqual(batch["unavailable"], ["bad"])
            self.assertFalse(batch["checks"][0]["ok"])
            self.assertNotIn("internal", str(batch))
        self.assertIsNone(monitor.NoRedirect().redirect_request(None, None, 302, None, {}, "http://localhost"))
        for url in ("http://example.org", "https://user@example.org", "file:///etc", "https://host/?key=x"):
            with self.assertRaises(ValueError):
                monitor.fetch(url, {"test": True}, "private")

    def test_unmounted_path_not_counted(self):
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(monitor.collect({"cache": {"kind": "volume", "path": folder}}, {})["unavailable"], ["cache"])

    def test_ping_and_interface(self):
        with patch.object(monitor, "command", return_value=Mock(stdout="25% packet loss\nrtt min/avg/max/mdev = 4.2/7.2/9.3/0.1 ms")):
            self.assertEqual(monitor.measure({"kind": "ping", "host": "gateway"}, {}), {"ms": 7.2, "loss": 25})
        with patch.object(monitor, "counters", return_value=[1000000, 2000000]), patch.object(monitor.time, "monotonic", return_value=2):
            self.assertEqual(monitor.measure({"kind": "network", "interface": "eth0"}, {"at": 0, "counts": [0, 0]}),
                             {"rxMbps": 4, "txMbps": 8})

    def test_private_pairing(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "connector.json"
            path.write_text(json.dumps({"url": "https://shipmate.example", "token": "a" * 64}))
            path.chmod(0o644)
            with self.assertRaises(ValueError):
                monitor.deliver({}, path)
            path.chmod(0o600)
            with patch.object(monitor, "fetch", return_value=(200, {"ok": True})) as sent:
                monitor.deliver({"retire": True}, path)
                sent.assert_called_once_with("https://shipmate.example/api/host-connector/metrics", {"retire": True}, "a"*64, True)

    def test_independent_watchdog_alerts_once_and_recovers(self):
        messages = []
        good = False

        def simulate(url, payload=None, read=False):
            if read:
                return 200, {"ok": good, "version": "test"}
            messages.append(payload)

        state = (0, False)
        with patch.object(monitor, "fetch", side_effect=simulate):
            for _ in range(5):
                state = monitor.heartbeat("https://shipmate.example", "private", *state)
            self.assertEqual(len(messages), 1)
            self.assertTrue(state[1])
            good = True
            for _ in range(2):
                state = monitor.heartbeat("https://shipmate.example", "private", *state)
        self.assertEqual(len(messages), 2)
        self.assertIn("recovered", messages[-1]["content"])
        self.assertNotIn("private", str(messages))


if __name__ == "__main__":
    unittest.main()
