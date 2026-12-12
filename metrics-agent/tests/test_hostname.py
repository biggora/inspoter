import os
import re
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import collector  # noqa: E402

FIXTURES_DIR = os.path.join(os.path.dirname(__file__), "fixtures", "proc")
COMPOSE_PATH = os.path.join(os.path.dirname(__file__), "..", "compose.yml")

BASE_ENV = {
    "METRICS_ENDPOINT": "https://dashboard.example.com/api/server-metrics",
    "METRICS_TOKEN": "secret-token",
    "SERVER_IPS": "203.0.113.20",
}


class LoadConfigServerHostnameTests(unittest.TestCase):
    def test_unset_empty_or_blank_is_none(self):
        self.assertIsNone(collector.load_config(dict(BASE_ENV))["server_hostname"])
        for value in ("", "   "):
            with self.subTest(value=value):
                env = {**BASE_ENV, "SERVER_HOSTNAME": value}
                self.assertIsNone(collector.load_config(env)["server_hostname"])

    def test_value_is_stripped(self):
        env = {**BASE_ENV, "SERVER_HOSTNAME": "  web-01  "}
        self.assertEqual(collector.load_config(env)["server_hostname"], "web-01")

    def test_255_characters_accepted(self):
        env = {**BASE_ENV, "SERVER_HOSTNAME": "a" * 255}
        self.assertEqual(collector.load_config(env)["server_hostname"], "a" * 255)

    def test_invalid_values_rejected(self):
        for value in ("a" * 256, "web 01", "web\t01", "web\x0001"):
            with self.subTest(value=value):
                env = {**BASE_ENV, "SERVER_HOSTNAME": value}
                with self.assertRaises(collector.ConfigError):
                    collector.load_config(env)


class HostnameResolutionTests(unittest.TestCase):
    def setUp(self):
        self._orig_server_hostname = collector.SERVER_HOSTNAME
        self._orig_host_proc = collector.HOST_PROC
        self._orig_host_root_probe = collector.HOST_ROOT_PROBE
        self._orig_server_ips = list(collector.SERVER_IPS)
        self._orig_sample_interval = collector.CPU_SAMPLE_INTERVAL
        self._orig_host_sys = collector.HOST_SYS
        collector.SERVER_HOSTNAME = None

    def tearDown(self):
        collector.SERVER_HOSTNAME = self._orig_server_hostname
        collector.HOST_PROC = self._orig_host_proc
        collector.HOST_ROOT_PROBE = self._orig_host_root_probe
        collector.SERVER_IPS = self._orig_server_ips
        collector.CPU_SAMPLE_INTERVAL = self._orig_sample_interval
        collector.HOST_SYS = self._orig_host_sys

    def _proc_dir(self, hostname_content):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        if hostname_content is not None:
            kernel_dir = os.path.join(tmp.name, "sys", "kernel")
            os.makedirs(kernel_dir)
            with open(os.path.join(kernel_dir, "hostname"), "w", encoding="utf-8") as handle:
                handle.write(hostname_content)
        return tmp.name

    def test_override_wins_over_proc_file(self):
        collector.SERVER_HOSTNAME = "override-01"
        self.assertEqual(collector._read_hostname(self._proc_dir("from-proc\n")), "override-01")

    def test_proc_file_used_without_override(self):
        self.assertEqual(collector._read_hostname(self._proc_dir("from-proc\n")), "from-proc")

    def test_falls_back_to_socket_when_file_missing_or_empty(self):
        for content in (None, "\n"):
            with self.subTest(content=content):
                with mock.patch("collector.socket.gethostname", return_value="container-id"):
                    self.assertEqual(
                        collector._read_hostname(self._proc_dir(content)), "container-id"
                    )

    def test_payload_hostname_is_the_override(self):
        collector.SERVER_HOSTNAME = "override-01"
        collector.HOST_PROC = FIXTURES_DIR
        collector.HOST_ROOT_PROBE = "/host/rootfs-probe"
        collector.HOST_SYS = os.path.join(os.path.dirname(FIXTURES_DIR), "sys", "empty")
        collector.SERVER_IPS = ["203.0.113.20"]
        collector.CPU_SAMPLE_INTERVAL = 0
        statvfs = mock.Mock(f_blocks=100, f_frsize=4096, f_bavail=50, f_bfree=60)
        with mock.patch("collector.os.statvfs", return_value=statvfs, create=True):
            payload = collector.collect_metrics()
        self.assertEqual(payload["hostname"], "override-01")


class ComposeHostnameGuardTests(unittest.TestCase):
    def setUp(self):
        with open(COMPOSE_PATH, "r", encoding="utf-8") as handle:
            self.compose = handle.read()

    def test_shares_host_uts_namespace(self):
        self.assertRegex(self.compose, r"(?m)^\s+uts: host\s*$")

    def test_passes_server_hostname_env(self):
        self.assertIn("SERVER_HOSTNAME: ${SERVER_HOSTNAME:-}", self.compose)

    def test_has_no_hostname_key(self):
        # `hostname:` conflicts with `uts: host`; the volume line only contains
        # "kernel/hostname", which this pattern does not match.
        self.assertIsNone(re.search(r"(?m)^\s+hostname:", self.compose))


if __name__ == "__main__":
    unittest.main()
