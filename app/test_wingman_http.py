"""Exercise Alfred's setup API through HTTP, using temporary device/profile files."""
import json
import tempfile
import threading
import unittest
import urllib.request
import urllib.error
from pathlib import Path
from unittest.mock import patch
from http.server import ThreadingHTTPServer
import server
import wingman_connection as wingman
import wingman_relay as relay
import resource_files


class SetupHTTPTest(unittest.TestCase):
    def test_pair_access_and_disconnect_register_and_withdraw_agent_tools(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);profile=root/'profile';profile.mkdir()
            config=profile/'config.yaml'
            config.write_text('mcp_servers:\n  existing:\n    command: preserved\n')
            patches=[patch.object(wingman,'SETTINGS',root/'wingman.json'),
                     patch.object(relay,'DATABASE',root/'relay.db'),
                     patch.object(wingman.context,'roster',lambda:{'agents':[{'profile':'dev','name':'Dev'}]}),
                     patch.object(wingman.context,'_home',lambda _:profile),
                     patch.object(wingman.context,'audit',lambda *args:None),
                     patch.object(resource_files,'BACKUPS',root/'backups'),
                     patch.object(server,'GATE_ON',False)]
            for item in patches:item.start()
            handler=type('QuietHandler',(server.Handler,),{'log_message':lambda *args:None})
            http=ThreadingHTTPServer(('127.0.0.1',0),handler)
            thread=threading.Thread(target=http.serve_forever,daemon=True);thread.start()
            base='http://127.0.0.1:'+str(http.server_port)
            def request(method,path,body=None,headers=None):
                raw=json.dumps(body).encode() if body is not None else None
                req=urllib.request.Request(base+path,data=raw,method=method,
                    headers={'Content-Type':'application/json','Origin':base,**(headers or {})})
                with urllib.request.urlopen(req,timeout=5) as response:return json.load(response)
            try:
                self.assertFalse(request('GET','/api/integrations/wingman')['paired'])
                pairing=request('POST','/api/integrations/wingman/connect',{'access_level':'browser_control'})
                self.assertFalse(wingman.SETTINGS.exists())
                paired=request('POST','/api/integrations/wingman/pair',{
                    'pairing_code':pairing['pairing_code'],'device_id':'fixture_browser','device_name':'Fixture browser'})
                self.assertTrue(paired['agent_tools_ready'])
                self.assertIn('scylax-wingman:',config.read_text())
                state=request('GET','/api/integrations/wingman')
                self.assertTrue(state['paired']);self.assertTrue(state['agent_tools_ready'])
                self.assertEqual(state['access_level'],'browser_control')
                state=request('POST','/api/integrations/wingman/access',{'access_level':'read_only'})
                self.assertEqual(state['access_level'],'read_only')
                self.assertEqual(wingman.load()['access'],'read_only')
                with self.assertRaises(urllib.error.HTTPError) as error:
                    request('GET','/api/integrations/wingman/device/next?device_id=fixture_browser&wait=0')
                self.assertEqual(error.exception.code,401)
                error.exception.close()
                state=request('DELETE','/api/integrations/wingman')
                self.assertFalse(state['paired'])
                self.assertNotIn('scylax-wingman:',config.read_text())
                self.assertIn('existing:',config.read_text())
                with self.assertRaises(urllib.error.HTTPError) as error:
                    request('POST','/api/integrations/wingman/connect',{},headers={'Origin':'https://attacker.invalid'})
                self.assertEqual(error.exception.code,403)
                error.exception.close()
            finally:
                http.shutdown();http.server_close();thread.join(2)
                for item in reversed(patches):item.stop()
