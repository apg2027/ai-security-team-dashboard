import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch, Mock

from local_gateway import ensure_local_gateway, watch_for_app


class LocalGatewayTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.home = self.root / '.my-personal-assistant/hermes'
        self.home.mkdir(parents=True)
        (self.home / 'config.yaml').write_text('platforms:\n  api_server:\n    port: 8643\n' +
            ''.join('  ' + p + ':\n    enabled: false\n' for p in ('telegram', 'slack', 'discord')))
        self.patcher = patch('local_gateway.Path.home', return_value=self.root)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)

    @patch('local_gateway.subprocess.run')
    def test_ready_is_scoped_and_uses_idempotent_ensure(self, run):
        run.return_value = subprocess.CompletedProcess([], 0, json.dumps({
            'state': 'ready', 'endpoint': {'profile_id': str(self.home)}}))
        self.assertEqual(ensure_local_gateway(self.home, '/app/hermes')['state'], 'ready')
        args, kwargs = run.call_args
        self.assertEqual(args[0], ['/app/hermes', 'gateway', 'ensure', '--json', '--timeout', '60'])
        self.assertEqual(kwargs['env']['HERMES_HOME'], str(self.home.resolve()))

    @patch('local_gateway.subprocess.run')
    def test_original_home_is_never_started(self, run):
        self.assertEqual(ensure_local_gateway(self.root / '.hermes', '/app/hermes')['state'], 'refused')
        run.assert_not_called()

    @patch('local_gateway.subprocess.run')
    def test_original_port_is_refused(self, run):
        (self.home / '.env').write_text('API_SERVER_PORT=8642\n')
        self.assertEqual(ensure_local_gateway(self.home, '/app/hermes')['state'], 'refused')
        run.assert_not_called()

    @patch('local_gateway.subprocess.run')
    def test_copied_enabled_bots_are_refused(self, run):
        p = self.home / 'config.yaml'
        p.write_text(p.read_text().replace('slack:\n    enabled: false', 'slack:\n    enabled: true'))
        self.assertEqual(ensure_local_gateway(self.home, '/app/hermes')['state'], 'refused')
        run.assert_not_called()

    @patch('local_gateway.subprocess.run')
    def test_other_runtime_or_pending_startup_is_not_ready(self, run):
        for payload in ({'state': 'ready', 'endpoint': {'profile_id': str(self.root / '.hermes')}}, {'state': 'starting'}):
            run.return_value = subprocess.CompletedProcess([], 0, json.dumps(payload))
            self.assertEqual(ensure_local_gateway(self.home, '/app/hermes')['state'], 'failed')

    @patch('local_gateway.subprocess.run', side_effect=subprocess.TimeoutExpired('hermes', 70))
    def test_timeout_does_not_stop_the_dashboard(self, run):
        self.assertEqual(ensure_local_gateway(self.home, '/app/hermes')['state'], 'failed')


class GatewayWatchdogTests(unittest.TestCase):
    def run_watchdog(self, results):
        stop = Mock()
        stop.is_set.return_value = False
        stop.wait.side_effect = [False] * (len(results) - 1) + [True]
        with patch('local_gateway.ensure_local_gateway', side_effect=results) as ensure:
            watch_for_app('/dedicated', '/launcher', stop)
        self.assertEqual(ensure.call_count, len(results))
        return [call.args[0] for call in stop.wait.call_args_list]

    def test_failure_backoff_caps_and_resets_after_recovery(self):
        failure = {'state': 'failed', 'reason': 'unavailable'}
        ready = {'state': 'ready', 'reason': None}
        delays = self.run_watchdog([failure] * 8 + [ready, failure])
        self.assertEqual(delays, [2, 4, 8, 16, 32, 60, 60, 60, 10, 2])

    def test_refused_configuration_is_rechecked_slowly(self):
        self.assertEqual(self.run_watchdog([{'state': 'refused', 'reason': 'unsafe_home'}]), [60])

    def test_unexpected_error_does_not_end_monitoring(self):
        self.assertEqual(self.run_watchdog([RuntimeError('check failed'), {'state': 'ready', 'reason': None}]), [2, 10])

    @patch('local_gateway.ensure_local_gateway')
    def test_no_checks_after_app_has_closed(self, ensure):
        stop = Mock()
        stop.is_set.return_value = True
        watch_for_app('/dedicated', '/launcher', stop)
        ensure.assert_not_called()

    def test_crash_and_recovery_emit_once_across_failed_retries(self):
        live = {'pid': 100, 'alive': True, 'state': 'running'}
        dead = {'pid': 100, 'alive': False, 'state': 'running'}
        recovered = {'pid': 200, 'alive': True, 'state': 'running'}
        ready = {'state': 'ready', 'reason': None}
        failed = {'state': 'failed', 'reason': 'unavailable'}
        with (patch('local_gateway.gateway_observation', side_effect=[live, live, dead, dead, dead, recovered]),
              patch('local_gateway.record_gateway_event') as record):
            self.run_watchdog([ready, failed, failed, ready])
        self.assertEqual([call.args[0] for call in record.call_args_list], ['crashed', 'recovered'])

    def test_initial_startup_and_intentional_stop_do_not_report_crash(self):
        live = {'pid': 100, 'alive': True, 'state': 'running'}
        stopped = {'pid': 100, 'alive': False, 'state': 'stopped'}
        with (patch('local_gateway.gateway_observation', side_effect=[None, live, stopped, live]),
              patch('local_gateway.record_gateway_event') as record):
            self.run_watchdog([{'state': 'ready', 'reason': None}] * 2)
        record.assert_not_called()


if __name__ == '__main__':
    unittest.main()
