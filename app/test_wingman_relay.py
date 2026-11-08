"""Alfred-compatible pairing and one-dispatch relay tests; no live browser actions."""
import tempfile
import time
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
import wingman_relay as relay


class RelayTest(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.cfg={'mode':'remote','access':'read_only','agents':['dev']}
        for item in (patch.object(relay,'DATABASE',Path(self.temp.name)/'relay.db'),
                     patch.object(relay.wingman,'load',lambda:self.cfg),
                     patch.object(relay.wingman,'activate_pairing',return_value={}),
                     patch.object(relay.context,'audit',lambda *args:None)):
            item.start();self.addCleanup(item.stop)

    def pair(self):
        code=relay.begin_pairing('read_only')['pairing_code']
        response=relay.pair({'pairing_code':code,'device_id':'device_123456','device_name':'Test browser'})
        self.token=response['device_token'];return code

    def heartbeat(self,**query):
        return relay.next_job(self.token,{'device_id':'device_123456','connected':'1','locked':'0','wait':'0',**query})

    def test_pairing_code_is_one_use_and_only_hashes_are_persisted(self):
        code=self.pair()
        with relay.db() as conn:
            self.assertEqual(conn.execute('SELECT COUNT(*) FROM pairings').fetchone()[0],0)
            self.assertNotIn(self.token,repr(conn.execute('SELECT * FROM device').fetchall()))
        with self.assertRaises(PermissionError):relay.pair({'pairing_code':code,'device_id':'device_987654','device_name':'Other'})
        self.assertTrue(relay.status()['paired'])

    def test_expired_code_and_wrong_device_token_are_rejected(self):
        code=relay.begin_pairing('read_only')['pairing_code']
        with relay.db() as conn:conn.execute('UPDATE pairings SET expires=0')
        with self.assertRaises(PermissionError):relay.pair({'pairing_code':code,'device_id':'device_123456'})
        self.pair()
        with self.assertRaises(PermissionError):relay.next_job('wrong',{'device_id':'device_123456'})

    def test_locked_browser_never_receives_a_job(self):
        self.pair();self.heartbeat()
        relay.enqueue('dev','browser_read_page',{'tabId':1})
        self.assertIsNone(self.heartbeat(locked='1')['job'])
        self.assertFalse(relay.status()['online'])

    def test_job_dispatched_once_and_duplicate_result_is_rejected(self):
        self.pair();self.heartbeat()
        job=relay.enqueue('dev','browser_read_page',{'tabId':1})
        claimed=self.heartbeat()['job'];self.assertEqual(claimed['id'],job)
        self.assertIsNone(self.heartbeat()['job'])
        body={'device_id':'device_123456','id':job,'result':{'text':'example'}}
        relay.complete(self.token,body)
        with self.assertRaises(ValueError):relay.complete(self.token,body)

    def test_pause_or_access_change_cancels_queued_work(self):
        self.pair();self.heartbeat();relay.enqueue('dev','browser_read_page',{'tabId':1})
        self.cfg['paused']=True
        self.assertIsNone(self.heartbeat()['job'])
        with relay.db() as conn:self.assertEqual(conn.execute('SELECT state FROM jobs').fetchone()[0],'cancelled')

    def test_readonly_device_and_unknown_arguments_reject_control(self):
        self.pair();self.heartbeat();self.cfg['access']='full'
        with self.assertRaises(ValueError):relay.enqueue('dev','browser_click',{'tabId':1,'selector':'button'})
        with self.assertRaises(ValueError):relay.enqueue('dev','browser_read_page',{'tabId':1,'sessionId':'other'})

    def test_disconnect_revokes_device_and_invalidates_pairings(self):
        self.pair();relay.disconnect()
        self.assertFalse(relay.status()['paired'])
        with self.assertRaises(PermissionError):self.heartbeat()

    def test_expired_assigned_job_is_uncertain_and_never_requeued(self):
        self.pair();self.heartbeat();relay.enqueue('dev','browser_read_page',{'tabId':1});self.heartbeat()
        with relay.db() as conn:conn.execute('UPDATE jobs SET expires=0')
        self.assertIsNone(self.heartbeat()['job'])
        with relay.db() as conn:self.assertEqual(conn.execute('SELECT state FROM jobs').fetchone()[0],'uncertain')

    def test_access_downgrade_invalidates_already_dispatched_work(self):
        self.pair();self.cfg['access']='full';relay.set_access('browser_control');self.heartbeat()
        relay.enqueue('dev','browser_click',{'tabId':1,'selector':'button'});self.heartbeat()
        self.cfg['access']='read_only';relay.set_access('read_only')
        with relay.db() as conn:self.assertEqual(conn.execute('SELECT state FROM jobs').fetchone()[0],'uncertain')

    def test_call_receives_fixture_result_through_the_relay_protocol(self):
        self.pair();self.heartbeat();output=[]
        worker=threading.Thread(target=lambda:output.append(relay.call('dev','browser_read_page',{'tabId':1})))
        worker.start()
        deadline=time.monotonic()+3
        while time.monotonic()<deadline:
            job=self.heartbeat()['job']
            if job:
                relay.complete(self.token,{'device_id':'device_123456','id':job['id'],'result':{'text':'Fixture page'}})
                break
            time.sleep(.02)
        worker.join(3)
        self.assertFalse(worker.is_alive());self.assertEqual(output,[{'text':'Fixture page'}])

    def test_public_device_endpoint_rejects_missing_credentials(self):
        self.pair()
        class Request:
            headers={}
            def _query(self):return {'device_id':['device_123456'],'wait':['0']}
            def _send(self,status,result):self.status=status
        request=Request();relay.handle(request,'GET','/api/integrations/wingman/device/next')
        self.assertEqual(request.status,401)

    def test_same_host_https_operator_can_start_pairing(self):
        import connections
        class Request:
            headers={'Host':'scylax.test','Origin':'https://scylax.test'}
            def _read_body(self):return b'{}',None
            def _send(self,status,result):self.status=status;self.result=result
        request=Request()
        connections.handle(request,'POST','/api/connections/wingman/pairing')
        self.assertEqual(request.status,200)
        self.assertIn('pairing_code',request.result)

    def test_pairing_returns_credential_when_agent_registration_fails(self):
        with patch.object(relay.wingman,'activate_pairing',side_effect=OSError('Fixture failure')):
            self.pair()
        self.assertTrue(self.token);self.assertTrue(relay.status()['paired'])

    def test_pairing_code_creation_does_not_grant_browser_access(self):
        import connections
        class Request:
            headers={'Host':'127.0.0.1:8900','Origin':'http://127.0.0.1:8900'}
            def _read_body(self):return b'{"access_level":"browser_control"}',None
            def _send(self,status,result):self.status=status
        with patch.object(relay.wingman,'activate_pairing') as activate:
            request=Request();connections.handle(request,'POST','/api/integrations/wingman/connect')
            self.assertEqual(request.status,200);activate.assert_not_called()

    def test_successful_pairing_registers_the_requested_access(self):
        code=relay.begin_pairing('browser_control')['pairing_code']
        with patch.object(relay.wingman,'activate_pairing') as activate:
            relay.pair({'pairing_code':code,'device_id':'device_123456'})
            activate.assert_called_once_with('browser_control')

    def test_operator_disconnect_does_not_require_a_request_body(self):
        import connections
        class Request:
            headers={'Host':'127.0.0.1:8900'}
            def _read_body(self):raise AssertionError('DELETE should not require a body')
            def _send(self,status,result):self.status=status
        with patch.object(relay.wingman,'disconnect_pairing',return_value={'paired':False}):
            request=Request();connections.handle(request,'DELETE','/api/integrations/wingman')
        self.assertEqual(request.status,200)
