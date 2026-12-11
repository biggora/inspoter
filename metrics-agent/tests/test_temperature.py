import errno
import io
import json
import os
import sys
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import collector  # noqa: E402

FIXTURES = os.path.join(os.path.dirname(__file__), "fixtures")
PROC_DIR = os.path.join(FIXTURES, "proc")
SYS_DIR = os.path.join(FIXTURES, "sys")

# Keys sent by agent 0.1.0; a host without a sensor must send exactly these.
LEGACY_KEYS = [
    "schemaVersion",
    "agentVersion",
    "capturedAt",
    "hostname",
    "ips",
    "cpu",
    "memory",
    "filesystem",
    "uptimeSeconds",
]


def sys_fixture(name):
    return os.path.join(SYS_DIR, name)


class ReadCpuTemperatureTests(unittest.TestCase):
    def test_package_label_preferred_over_hotter_cores(self):
        # Package 54.0, Core 0 51.0, Core 1 58.0; an unrelated nvme chip at 70.0.
        self.assertEqual(collector._read_cpu_temperature(sys_fixture("coretemp")), 54.0)

    def test_k10temp_tctl_preferred_over_hotter_ccd(self):
        # Tctl 61.5, Tccd1 66.0.
        self.assertEqual(collector._read_cpu_temperature(sys_fixture("k10temp")), 61.5)

    def test_unlabelled_chip_uses_maximum_input(self):
        self.assertEqual(collector._read_cpu_temperature(sys_fixture("maxchip")), 47.0)

    def test_thermal_zone_fallback_when_no_cpu_hwmon(self):
        # hwmon0 is "acpitz" (not a CPU chip, 99 C); only x86_pkg_temp counts.
        self.assertEqual(collector._read_cpu_temperature(sys_fixture("thermal_zone")), 48.0)

    def test_implausible_readings_are_dropped(self):
        # 0 C and 255 C are outside 1..149.
        self.assertIsNone(collector._read_cpu_temperature(sys_fixture("implausible")))

    def test_empty_tree_returns_none(self):
        self.assertIsNone(collector._read_cpu_temperature(sys_fixture("empty")))

    def test_missing_sys_dir_returns_none(self):
        self.assertIsNone(collector._read_cpu_temperature(sys_fixture("does-not-exist")))

    def test_garbage_file_is_skipped_without_exception(self):
        # hwmon0: temp1_input is garbage, temp2_input is 47000; hwmon1: only garbage.
        self.assertEqual(collector._read_cpu_temperature(sys_fixture("garbage")), 47.0)

    def test_io_errors_do_not_raise(self):
        with mock.patch(
            "collector._read_text", side_effect=OSError(errno.EIO, "Input/output error")
        ):
            self.assertIsNone(collector._read_cpu_temperature(sys_fixture("coretemp")))

    def test_unexpected_error_does_not_raise(self):
        with mock.patch("collector._hwmon_temperature", side_effect=RuntimeError("boom")):
            self.assertIsNone(collector._read_cpu_temperature(sys_fixture("coretemp")))

    def test_no_sensor_is_logged_once_per_process(self):
        collector._no_sensor_logged = False
        with self.assertLogs("metrics-agent", level="INFO") as captured:
            collector._read_cpu_temperature(sys_fixture("empty"))
            collector._read_cpu_temperature(sys_fixture("empty"))
            collector._read_cpu_temperature(sys_fixture("empty"))
        self.assertEqual(len(captured.records), 1)


class CollectMetricsTemperatureTests(unittest.TestCase):
    def setUp(self):
        self._saved = (
            collector.HOST_PROC,
            collector.HOST_ROOT_PROBE,
            collector.HOST_SYS,
            list(collector.SERVER_IPS),
            collector.CPU_SAMPLE_INTERVAL,
            collector._temperature_disabled,
        )
        collector.HOST_PROC = PROC_DIR
        collector.HOST_ROOT_PROBE = "/host/rootfs-probe"
        collector.SERVER_IPS = ["203.0.113.20"]
        collector.CPU_SAMPLE_INTERVAL = 0
        collector._temperature_disabled = False
        statvfs = mock.Mock(f_blocks=100, f_frsize=4096, f_bavail=50, f_bfree=60)
        patcher = mock.patch("collector.os.statvfs", return_value=statvfs, create=True)
        patcher.start()
        self.addCleanup(patcher.stop)

    def tearDown(self):
        (
            collector.HOST_PROC,
            collector.HOST_ROOT_PROBE,
            collector.HOST_SYS,
            collector.SERVER_IPS,
            collector.CPU_SAMPLE_INTERVAL,
            collector._temperature_disabled,
        ) = self._saved

    def test_payload_without_sensor_has_the_0_1_0_shape(self):
        collector.HOST_SYS = sys_fixture("empty")
        payload = collector.collect_metrics()

        self.assertEqual(list(payload), LEGACY_KEYS)
        self.assertNotIn("temperature", payload)
        self.assertNotIn("temperature", json.dumps(payload))

    def test_payload_with_sensor_carries_temperature(self):
        collector.HOST_SYS = sys_fixture("coretemp")
        payload = collector.collect_metrics()

        self.assertEqual(payload["temperature"], {"cpuCelsius": 54.0})
        self.assertEqual(sorted(payload), sorted(LEGACY_KEYS + ["temperature"]))
        self.assertEqual(payload["schemaVersion"], 1)

    def test_collect_survives_temperature_failure(self):
        collector.HOST_SYS = sys_fixture("coretemp")
        with mock.patch("collector._hwmon_temperature", side_effect=RuntimeError("boom")):
            payload = collector.collect_metrics()

        self.assertEqual(list(payload), LEGACY_KEYS)

    def test_disabled_flag_suppresses_temperature(self):
        collector.HOST_SYS = sys_fixture("coretemp")
        collector._temperature_disabled = True
        self.assertNotIn("temperature", collector.collect_metrics())

    def test_host_sys_comes_from_config(self):
        env = {
            "METRICS_ENDPOINT": "https://dashboard.example.com/api/server-metrics",
            "METRICS_TOKEN": "secret-token",
            "SERVER_IPS": "203.0.113.20",
        }
        self.assertEqual(collector.load_config(env)["host_sys"], "/sys")
        self.assertEqual(collector.load_config({**env, "HOST_SYS": "/x"})["host_sys"], "/x")


class TemperatureFallbackPushTests(unittest.TestCase):
    """An old dashboard (strict schema) answers 400 to the unknown key."""

    def setUp(self):
        self._saved = (
            collector.METRICS_ENDPOINT,
            collector.METRICS_TOKEN,
            collector._bound_mode,
            collector._temperature_disabled,
            collector.HOST_SYS,
        )
        collector.METRICS_ENDPOINT = "https://example.test/api/server-metrics"
        collector.METRICS_TOKEN = "test-token"
        collector._bound_mode = False
        collector._temperature_disabled = False
        collector.HOST_SYS = sys_fixture("coretemp")

    def tearDown(self):
        (
            collector.METRICS_ENDPOINT,
            collector.METRICS_TOKEN,
            collector._bound_mode,
            collector._temperature_disabled,
            collector.HOST_SYS,
        ) = self._saved

    @staticmethod
    def _ok(status=200):
        response = mock.MagicMock()
        response.status = status
        response.read.return_value = b"{}"
        response.__enter__.return_value = response
        response.__exit__.return_value = False
        return response

    @staticmethod
    def _http_error(status):
        return urllib.error.HTTPError(
            "https://example.test/api/server-metrics", status, "err", {}, io.BytesIO(b"{}")
        )

    @staticmethod
    def _sent_bodies(urlopen_mock):
        return [json.loads(call.args[0].data) for call in urlopen_mock.call_args_list]

    def test_400_is_resent_without_temperature_and_flag_persists(self):
        payload = {"hostname": "x", "temperature": {"cpuCelsius": 54.0}}
        with mock.patch(
            "collector.urllib.request.urlopen",
            side_effect=[self._http_error(400), self._ok(200)],
        ) as urlopen_mock:
            with self.assertLogs("metrics-agent", level="WARNING") as captured:
                status = collector.push_with_temperature_fallback(payload, 5)

        self.assertEqual(status, 200)
        first, second = self._sent_bodies(urlopen_mock)
        self.assertIn("temperature", first)
        self.assertEqual(second, {"hostname": "x"})
        self.assertTrue(collector._temperature_disabled)
        self.assertEqual(
            [r.getMessage() for r in captured.records if "temperature" in r.getMessage()],
            ["dashboard rejected temperature field; sending without it"],
        )

        # The flag holds: later snapshots are collected and pushed without it.
        with mock.patch("collector.os.statvfs", create=True) as statvfs:
            statvfs.return_value = mock.Mock(f_blocks=1, f_frsize=1, f_bavail=1)
            with mock.patch.object(collector, "HOST_PROC", PROC_DIR), mock.patch.object(
                collector, "CPU_SAMPLE_INTERVAL", 0
            ):
                next_payload = collector.collect_metrics()
        self.assertNotIn("temperature", next_payload)

        with mock.patch(
            "collector.urllib.request.urlopen", return_value=self._ok(200)
        ) as urlopen_mock:
            collector.push_with_temperature_fallback(next_payload, 5)
        self.assertEqual(urlopen_mock.call_count, 1)

    def test_400_without_temperature_is_not_retried(self):
        with mock.patch(
            "collector.urllib.request.urlopen", side_effect=[self._http_error(400)]
        ) as urlopen_mock:
            status = collector.push_with_temperature_fallback({"hostname": "x"}, 5)

        self.assertEqual(status, 400)
        self.assertEqual(urlopen_mock.call_count, 1)
        self.assertFalse(collector._temperature_disabled)

    def test_resend_rejected_too_keeps_temperature_enabled(self):
        payload = {"hostname": "x", "temperature": {"cpuCelsius": 54.0}}
        with mock.patch(
            "collector.urllib.request.urlopen",
            side_effect=[self._http_error(400), self._http_error(400)],
        ):
            status = collector.push_with_temperature_fallback(payload, 5)

        self.assertEqual(status, 400)
        self.assertFalse(collector._temperature_disabled)

    def test_other_errors_with_temperature_are_not_retried(self):
        payload = {"hostname": "x", "temperature": {"cpuCelsius": 54.0}}
        for status_code in (401, 409, 422, 429, 503):
            with self.subTest(status=status_code):
                with mock.patch(
                    "collector.urllib.request.urlopen",
                    side_effect=[self._http_error(status_code)],
                ) as urlopen_mock:
                    status = collector.push_with_temperature_fallback(payload, 5)
                self.assertEqual(status, status_code)
                self.assertEqual(urlopen_mock.call_count, 1)
                self.assertFalse(collector._temperature_disabled)

    def test_2xx_with_temperature_is_sent_once(self):
        payload = {"hostname": "x", "temperature": {"cpuCelsius": 54.0}}
        with mock.patch(
            "collector.urllib.request.urlopen", return_value=self._ok(201)
        ) as urlopen_mock:
            status = collector.push_with_temperature_fallback(payload, 5)

        self.assertEqual(status, 201)
        self.assertEqual(urlopen_mock.call_count, 1)
        self.assertFalse(collector._temperature_disabled)


if __name__ == "__main__":
    unittest.main()
