"""Isolated action review tests; external writes are always mocked."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import connections as c
import connection_actions as a

class ActionTest(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);self.row={'account':'ca_test','agents':['default'],'access':'approval'}
        patches=[patch.object(a,'DATABASE',self.root/'queue.db'),patch.object(c,'load',lambda:{'github':self.row}),patch.object(c,'accounts',lambda fresh=False:{'github':[{'id':'ca_test','status':'ACTIVE'}]}),patch.object(c.context,'audit',lambda *args:None)]
        for p in patches:p.start();self.addCleanup(p.stop)
        self.cli=patch.object(c,'run',side_effect=self.run_cli).start();self.addCleanup(patch.stopall)
        self.executions=0
    def run_cli(self,args,**kwargs):
        if '--get-schema' in args:return {'inputSchema':{'type':'object','required':['title'],'properties':{'title':{'type':'string'}}}}
        self.executions+=1;return {'successful':True,'data':{'id':123}}
    def body(self):return {'provider':'github','slug':'GITHUB_CREATE_AN_ISSUE','arguments':{'title':'Temporary fixture'},'summary':'Fixture only'}
    def test_action_waits_for_approval_and_cannot_execute_twice(self):
        staged=a.stage(self.body(),'default');self.assertEqual(staged['status'],'pending');self.assertEqual(self.executions,0)
        self.assertEqual(a.decide({'id':staged['id']},'approve')['status'],'succeeded');self.assertEqual(self.executions,1)
        with self.assertRaises(c.ConnectionError):a.decide({'id':staged['id']},'approve')
        self.assertEqual(self.executions,1)
    def test_duplicate_submission_returns_existing_request(self):
        x=a.stage(self.body(),'default');y=a.stage(self.body(),'default');self.assertEqual(x['id'],y['id'])
        a.decide({'id':x['id']},'approve');z=a.stage(self.body(),'default');self.assertEqual(z['id'],x['id']);self.assertEqual(z['status'],'succeeded')
    def test_expired_requests_do_not_execute(self):
        x=a.stage(self.body(),'default')
        with a.db() as conn:conn.execute('UPDATE actions SET expires=0 WHERE id=?',(x['id'],))
        with self.assertRaises(c.ConnectionError):a.decide({'id':x['id']},'approve')
        self.assertEqual(self.executions,0)
    def test_argument_order_does_not_bypass_duplicate_protection(self):
        body=self.body();body['arguments']={'title':'T','body':'B'};x=a.stage(body,'default')
        body['arguments']={'body':'B','title':'T'};y=a.stage(body,'default');self.assertEqual(x['id'],y['id'])
    def test_direct_cli_hook_blocks_shell_but_allows_native_tools(self):
        import subprocess,sys
        script=Path(__file__).with_name('connection_guard.py')
        def run(tool,args):
            return subprocess.run([sys.executable,str(script)],input=json.dumps({'tool_name':tool,'arguments':args}),capture_output=True,text=True,check=True).stdout
        self.assertEqual(json.loads(run('terminal',{'command':'composio execute GMAIL_SEND_EMAIL'}))['decision'],'block')
        self.assertEqual(run('scylax_connection_read',{'provider':'github','operation':'repositories'}),'')

    def test_readonly_and_unassigned_agents_cannot_request_actions(self):
        self.row['access']='read_only'
        with self.assertRaises(c.ConnectionError):a.stage(self.body(),'default')
        self.row['access']='approval'
        with self.assertRaises(c.ConnectionError):a.stage(self.body(),'dev')
    def test_rejected_requests_do_not_execute(self):
        x=a.stage(self.body(),'default');self.assertEqual(a.decide({'id':x['id']},'reject')['status'],'rejected');self.assertEqual(self.executions,0)
    def test_account_or_permissions_change_invalidates_approval(self):
        x=a.stage(self.body(),'default');self.row['access']='full'
        with self.assertRaises(c.ConnectionError):a.decide({'id':x['id']},'approve')
        self.assertEqual(self.executions,0)
    def test_changed_account_cannot_be_used(self):
        x=a.stage(self.body(),'default');self.row['account']='other'
        with self.assertRaises(c.ConnectionError):a.decide({'id':x['id']},'approve')
        self.assertEqual(self.executions,0)
    def test_provider_slug_must_match(self):
        body=self.body();body['slug']='GMAIL_SEND_EMAIL'
        with self.assertRaises(c.ConnectionError):a.stage(body,'default')
    def test_failure_is_uncertain_and_never_replayed(self):
        x=a.stage(self.body(),'default')
        with patch.object(c,'run',side_effect=c.ConnectionError('timeout')):self.assertEqual(a.decide({'id':x['id']},'approve')['status'],'uncertain')
        with self.assertRaises(c.ConnectionError):a.decide({'id':x['id']},'approve')
    def test_full_access_executes_for_the_assigned_agent(self):
        self.row['access']='full';x=a.stage(self.body(),'default');self.assertEqual(x['status'],'succeeded');self.assertEqual(self.executions,1)
    def test_agent_cannot_approve_in_approval_mode(self):
        x=a.stage(self.body(),'default')
        with self.assertRaises(c.ConnectionError):a.decide({'id':x['id']},'approve',profile='default')
        self.assertEqual(self.executions,0)
    def test_required_fields_checked_before_queue(self):
        body=self.body();body['arguments']={}
        with self.assertRaises(c.ConnectionError):a.stage(body,'default')
    def test_note_versions_prevent_overwrite_and_archiving_keeps_copy(self):
        vault=self.root/'vault';vault.mkdir();(vault/'.obsidian').mkdir();note=vault/'test.md';note.write_text('original');row={'vault':str(vault)}
        with self.assertRaises(c.ConnectionError):a.write_note(row,'OBSIDIAN_WRITE_NOTE',{'path':'test.md','text':'wrong','version':None})
        import hashlib
        version=hashlib.sha256(note.read_bytes()).hexdigest()
        with patch.object(c.context,'DATA_DIR',self.root/'data'):
            a.write_note(row,'OBSIDIAN_DELETE_NOTE',{'path':'test.md','version':version})
        self.assertFalse(note.exists());self.assertEqual(next((self.root/'data/archived-notes').rglob('test.md')).read_text(),'original')

    def test_handled_requests_can_be_cleared_but_waiting_ones_cannot(self):
        done=a.stage(self.body(),'default');a.decide({'id':done['id']},'approve')
        body=self.body();body['arguments']={'title':'Other'};waiting=a.stage(body,'default')
        ids=lambda:{row['id'] for row in a.list_actions()}
        self.assertEqual(a.dismiss({'ids':[done['id'],waiting['id']]}),{'cleared':1})
        self.assertEqual(ids(),{waiting['id']})  # a request still waiting for the owner stays visible
        # The row is only hidden: its status is still there for the agent that asked.
        with a.db() as conn:self.assertEqual(conn.execute('SELECT status FROM actions WHERE id=?',(done['id'],)).fetchone()[0],'succeeded')
        a.decide({'id':waiting['id']},'reject')
        self.assertEqual(a.dismiss({'all':True}),{'cleared':1});self.assertEqual(ids(),set())
        for bad in ({},{'ids':[]},{'ids':'x'},{'all':'yes'}):
            with self.assertRaises(c.ConnectionError):a.dismiss(bad)

class InlineResultTest(unittest.TestCase):
    """Large results come back as a file path; agents get the contents instead (only from Composio's folder)."""
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.tmp=Path(self.temp.name);(self.tmp/'composio/adhoc_x').mkdir(parents=True)
        p=patch('tempfile.gettempdir',return_value=str(self.tmp));p.start();self.addCleanup(p.stop)
    def stored(self,text,where='composio/adhoc_x/out.json'):
        path=self.tmp/where;path.parent.mkdir(parents=True,exist_ok=True);path.write_text(text)
        return {'successful':True,'storedInFile':True,'outputFilePath':str(path)}
    def test_small_file_is_inlined_and_plain_results_pass_through(self):
        self.assertEqual(a.inline_result(self.stored('{"events": [1, 2]}')),{'successful':True,'data':{'events':[1,2]}})
        self.assertEqual(a.inline_result({'successful':True,'data':{'x':1}}),{'successful':True,'data':{'x':1}})
    def test_very_large_file_is_cut_with_a_note(self):
        with patch.object(a,'INLINE_LIMIT',100000):r=a.inline_result(self.stored(json.dumps({'events':['x'*50]*5000})))
        self.assertTrue(r['truncated']);self.assertEqual(len(r['data']),100000);self.assertIn('narrow the request',r['note'])
    def test_files_outside_composio_folder_are_not_read(self):
        for where in ('elsewhere/out.json','composio/../secret.json'):
            r=a.inline_result(self.stored('{"secret": 1}',where))
            self.assertNotIn('data',r);self.assertIn('Narrow the request',r['error'])

class PartsTest(unittest.TestCase):
    """Results bigger than Hermes shows an agent at once come in parts, readable only by the agent that asked."""
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        p=patch.object(a,'PARTS_DIR',Path(self.temp.name)/'parts');p.start();self.addCleanup(p.stop)
    def test_small_results_are_unchanged(self):
        self.assertEqual(a.in_parts({'data':[1,2]},'scout'),{'data':[1,2]})
    def test_large_result_comes_in_parts_that_rebuild_it(self):
        result={'provider':'azure_monitor_activity_log','data':{'events':[{'op':'x'*90}]*1000}}
        first=a.in_parts(result,'scout')
        self.assertEqual(first['part'],1);self.assertGreater(first['parts'],1);self.assertLessEqual(len(first['text']),a.PART_CHARS)
        text=first['text']+''.join(a.result_part({'result_id':first['result_id'],'part':n},'scout')['text'] for n in range(2,first['parts']+1))
        self.assertEqual(json.loads(text),result)
        with self.assertRaises(c.ConnectionError):a.result_part({'result_id':first['result_id'],'part':2},'patch')
        with self.assertRaises(c.ConnectionError):a.result_part({'result_id':first['result_id'],'part':first['parts']+1},'scout')
        for bad in ({'result_id':'../x','part':2},{'result_id':first['result_id'],'part':True},{'result_id':'0'*32,'part':2}):
            with self.assertRaises(c.ConnectionError):a.result_part(bad,'scout')

if __name__=='__main__':unittest.main()
