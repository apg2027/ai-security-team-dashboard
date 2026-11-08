"""Local Wingman integration checks with no real browser actions."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import wingman_connection as w
import resource_files
import wingman_relay

class WingmanTest(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name)
  self.home=self.root/'agent';self.home.mkdir();self.config=self.home/'config.yaml';self.config.write_text('model: original\nmcp_servers:\n  existing:\n    command: unchanged\n')
  for p in [patch.object(w,'SETTINGS',self.root/'wingman.json'),patch.object(wingman_relay,'DATABASE',self.root/'relay.db'),patch.object(w.context,'_home',lambda p:self.home),patch.object(w.context,'roster',lambda:{'agents':[{'profile':'dev','name':'Dev'}]}),patch.object(w.context,'audit',lambda *args:None),patch.object(resource_files,'BACKUPS',self.root/'backups'),patch.object(w,'command',lambda:['node','fixture.js'])]:p.start();self.addCleanup(p.stop)
 def configure(self,access='read_only'):
  with patch.object(w,'status',return_value={}):w.configure({'action':'save','port':7870,'access':access,'agents':['dev']})
 def test_save_pause_remove_preserves_existing_mcp(self):
  self.configure();self.assertIn('scylax-wingman:',self.config.read_text());self.assertIn('existing:',self.config.read_text())
  with patch.object(w,'status',return_value={}):w.configure({'action':'pause'})
  self.assertNotIn('scylax-wingman:',self.config.read_text())
  with self.assertRaises(ValueError):w.granted('dev')
  with patch.object(w,'status',return_value={}):w.configure({'action':'remove'})
  self.assertIn('existing:',self.config.read_text())
 def test_reject_invalid_ports_and_unknown_agents(self):
  for port in (0,True,65536,'invalid'):
   with self.assertRaises(ValueError):w.port_number(port)
  with self.assertRaises(ValueError):w.configure({'action':'save','port':7870,'access':'read_only','agents':['unknown']})
 def test_locked_is_not_online(self):
  self.configure()
  with patch.object(w,'run',return_value={'running':True,'locked':True,'extensionConnected':True}):
   status=w.status();self.assertTrue(status['locked']);self.assertFalse(status['online']);self.assertEqual(status['status'],'locked')
 def test_readonly_rejects_control_and_unassigned_agents(self):
  self.configure()
  with self.assertRaises(ValueError):w.call('dev','browser_click',{})
  with self.assertRaises(ValueError):w.call('default','browser_read_page',{})
 def test_session_id_is_isolated_and_cannot_be_overridden(self):
  self.configure('full')
  with patch.object(w,'status',return_value={'online':True}),patch.object(w,'run',return_value={'ok':True}) as run:
   w.call('dev','browser_click',{'tabId':1});self.assertEqual(json.loads(run.call_args.args[0][2])['sessionId'],'scylax-dev')
   with self.assertRaises(ValueError):w.call('dev','browser_click',{'sessionId':'Codex'})
 def test_native_metadata_respects_access(self):
  self.configure()
  with patch.object(w,'run',return_value={'tools':[{'name':'browser_read_page','inputSchema':{'properties':{'sessionId':{'type':'string'},'tabId':{'type':'integer'}}}},{'name':'browser_click','inputSchema':{}}]}):
   tools=w.definitions('dev');self.assertEqual(len(tools),1);self.assertNotIn('sessionId',tools[0]['inputSchema']['properties'])
 def test_pairing_registers_the_crew_without_a_separate_save_step(self):
  w.activate_pairing('browser_control')
  self.assertEqual(w.load()['mode'],'remote');self.assertEqual(w.load()['agents'],['dev'])
  self.assertEqual(w.load()['access'],'full');self.assertIn('scylax-wingman:',self.config.read_text())
  self.assertIn('existing:',self.config.read_text())
 def test_access_changes_save_for_a_paired_browser(self):
  w.activate_pairing('read_only')
  with patch.object(wingman_relay,'status',return_value={'paired':True,'device_access':'read_only','status':'bridge_offline'}):w.change_pairing_access('browser_control')
  self.assertEqual(w.load()['access'],'full')
 def test_unpaired_access_change_is_rejected(self):
  with self.assertRaises(ValueError):w.change_pairing_access('browser_control')
 def test_disconnect_withdraws_registered_tools(self):
  w.activate_pairing('read_only');w.disconnect_pairing()
  self.assertNotIn('scylax-wingman:',self.config.read_text());self.assertIn('existing:',self.config.read_text())
 def test_setup_status_does_not_report_local_bridge_as_paired(self):
  self.configure()
  with patch.object(w,'run',return_value={'running':True,'locked':False,'extensionConnected':True}):
   status=w.pairing_status();self.assertFalse(status['paired']);self.assertEqual(status['connection_state'],'not_connected')

if __name__=='__main__':unittest.main()
