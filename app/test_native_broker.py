import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


class NativeBrokerTests(unittest.TestCase):
    def test_local_capabilities_are_profile_scoped_and_contain_no_cloud_credentials(self):
        import native_broker as broker
        with tempfile.TemporaryDirectory() as root:
            data=Path(root)/'dashboard';data.mkdir()
            atlas=broker.environment('default',data)
            gate=broker.environment('gate',data)
            self.assertNotEqual(atlas['SCYLAX_NATIVE_KEY'],gate['SCYLAX_NATIVE_KEY'])
            self.assertEqual(set(atlas),{'SCYLAX_NATIVE_KEY','SCYLAX_NATIVE_BROKER'})
            self.assertEqual(stat.S_IMODE(broker.key_path(data).stat().st_mode),0o600)
            seen=[]
            server=broker.start(data,handler=lambda profile,name,body:seen.append((profile,name,body)) or {'ok':True})
            try:
                self.assertEqual(broker.request('default','scylax_connection_read',{'provider':'microsoft_security'},atlas),{'ok':True})
                with self.assertRaises(ValueError):
                    broker.request('gate','scylax_connection_read',{'provider':'microsoft_security'},atlas)
                self.assertEqual(seen,[('default','scylax_connection_read',{'provider':'microsoft_security'})])
            finally:server.shutdown();server.server_close()

    def test_dispatch_keeps_the_agent_profile_and_rejects_owner_actions(self):
        import native_broker as broker
        import connection_actions
        with patch.object(connection_actions,'execute_read',return_value={'ok':True}) as run:
            body={'provider':'microsoft_security','slug':'MICROSOFT_SECURITY_LIST_INCIDENTS','arguments':{'top':1}}
            self.assertEqual(broker.dispatch('gate','scylax_connection_execute_read',body),{'ok':True})
            run.assert_called_once_with(body,'gate')
        with self.assertRaises(ValueError):
            broker.dispatch('gate','approve',{'id':'owner-action'})
        with self.assertRaises(ValueError):
            broker.dispatch('gate','scylax_connection_execute_read',{'provider':'github'})

    def test_unavailable_bridge_fails_closed(self):
        import native_broker as broker
        with self.assertRaises(ValueError):
            broker.request('gate','scylax_connection_read',{}, {'SCYLAX_NATIVE_KEY':'test','SCYLAX_NATIVE_BROKER':'/no/such/socket'})

    def test_mcp_native_calls_use_the_broker_without_cloud_environment(self):
        import connection_runtime as runtime
        import native_broker
        body={'provider':'azure_devops','operation':'projects'}
        with patch.dict(os.environ,{'SCYLAX_NATIVE_BROKER':'/private/socket'},clear=True), patch.object(runtime,'profile','gate'), patch.object(native_broker,'request',return_value={'projects':[]}) as request:
            result=runtime.handle({'method':'tools/call','params':{'name':'scylax_connection_read','arguments':body}})
            self.assertFalse(result['isError'])
            request.assert_called_once_with('gate','scylax_connection_read',body)
