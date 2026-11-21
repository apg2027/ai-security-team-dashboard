import tempfile
import unittest
from pathlib import Path

from gateway_health import configured_api_port, gateway_state


class GatewayHealthTests(unittest.TestCase):
    def test_live_states_are_preserved(self):
        for state in ('running', 'degraded', 'starting', 'stopping'):
            self.assertEqual(gateway_state(state, True), state)

    def test_dead_gateway_never_looks_healthy(self):
        for state in ('running', 'degraded', None):
            self.assertEqual(gateway_state(state, False), 'stopped')

    def test_unknown_state_is_not_running(self):
        self.assertEqual(gateway_state('unknown', True), 'stopped')

    def test_port_belongs_to_api_section(self):
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory) / 'config.yaml'
            p.write_text('platforms:\n  api_server:\n    port: 8643\n  other:\n    port: 9999\n')
            self.assertEqual(configured_api_port(directory), 8643)
            env = Path(directory) / '.env'
            env.write_text('API_SERVER_PORT=8644\n')
            self.assertEqual(configured_api_port(directory), 8644)
            env.unlink()
            p.write_text('platforms:\n  api_server:\n    port: 8642\n    extra:\n      port: 8643\n')
            self.assertEqual(configured_api_port(directory), 8643)
            for value in ('bad', '0', '65536'):
                p.write_text('platforms:\n  api_server:\n    port: ' + value + '\n')
                self.assertIsNone(configured_api_port(directory))


if __name__ == '__main__':
    unittest.main()
