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
        self.executions=0;a._SCHEMAS.clear()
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

class ZohoReadTest(unittest.TestCase):
    def test_entity_prefixed_mail_reads_work_without_granting_write_access(self):
        reads=('ZOHO_MAIL_ACCOUNTS_LIST_ACCOUNTS','ZOHO_MAIL_FOLDERS_LIST_FOLDERS',
               'ZOHO_MAIL_MESSAGES_LIST_EMAILS','ZOHO_MAIL_MESSAGES_GET_MESSAGE_CONTENT')
        with patch.object(a,'read_connection',return_value={'account':'staging_mail'}),\
             patch.object(a,'schema',return_value={'inputSchema':{'type':'object'}}),\
             patch.object(c,'run',return_value={'successful':True,'data':{'verified':True}}) as run:
            for slug in reads:
                with self.subTest(slug=slug):
                    result=a.execute_read({'provider':'zoho_mail','slug':slug,'arguments':{}},'assistant')
                    self.assertTrue(result['data']['successful'])
            self.assertEqual(run.call_count,len(reads))
            for slug in ('ZOHO_MAIL_MESSAGES_SEND_EMAIL','ZOHO_MAIL_MESSAGES_DELETE_EMAIL',
                         'ZOHO_MAIL_ACCOUNTS_UPDATE_ACCOUNT','ZOHO_MAIL_MESSAGES_GET_MESSAGE_CONTENT_DELETE',
                         'ZOHO_MAIL_UNKNOWN_LIST_THINGS'):
                with self.subTest(slug=slug),self.assertRaises(c.ConnectionError):
                    a.execute_read({'provider':'zoho_mail','slug':slug,'arguments':{}},'assistant')
            self.assertEqual(run.call_count,len(reads))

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

class CountTest(unittest.TestCase):
    """count_by: the app pages through a list and returns counts per value, not the records."""
    def pages(self,pages):
        calls=[]
        def fetch(args):
            calls.append(args);n=len(calls)-1
            return {'successful':True,'data':{'data':{'events':pages[n],'has_more':n+1<len(pages),'next_cursor':f'c{n+1}' if n+1<len(pages) else None}}}
        return fetch,calls
    def test_counts_across_pages_with_either_cursor_style(self):
        pages=[[{'op':{'value':'listKeys'}}]*3+[{'op':{'value':'write'}}],[{'op':{'value':'listKeys'}}]*2]
        fetch,calls=self.pages(pages)
        r=a.count_values('m',fetch,{'start_time':'t'},'op','next_cursor',10)
        self.assertEqual(r['counts'],[{'value':'listKeys','count':5},{'value':'write','count':1}])
        self.assertEqual((r['records_counted'],r['pages_read'],r['complete']),(6,2,True))
        self.assertEqual(calls,[{'start_time':'t'},{'next_cursor':'c1'}])  # Azure keeps the range itself
        fetch,calls=self.pages(pages)
        a.count_values('m',fetch,{'page_size':5},'op','cursor',10)
        self.assertEqual(calls,[{'page_size':5},{'page_size':5,'cursor':'c1'}])  # Entra wants it repeated
    def test_page_limit_says_counts_are_partial(self):
        fetch,_=self.pages([[{'a':1}]]*5)
        r=a.count_values('m',fetch,{},'a','next_cursor',2)
        self.assertFalse(r['complete']);self.assertEqual(r['records_counted'],2);self.assertIn('partial',r['note'])
    def test_nested_missing_and_empty_fields(self):
        fetch,_=self.pages([[{'x':{'y':'q'}},{'x':{}},{'x':{'y':''}}]])
        self.assertEqual({c['value']:c['count'] for c in a.count_values('m',fetch,{},'x.y',None,5)['counts']},{'q':1,'(missing)':1,'(empty)':1})
        fetch,_=self.pages([[{'name':'a','id':1}]])
        self.assertIn('Fields on the first record: id, name',a.count_values('m',fetch,{},'nope',None,5)['note'])
    def test_devops_text_results_are_counted(self):
        text='<<abc>> [UNTRUSTED AZURE DEVOPS CONTENT] <<abc>>\n{"value":[{"state":"To Do"},{"state":"Done"},{"state":"To Do"}]}\n<</abc>>'
        r=a.count_values('azure_devops',lambda args:text,{},'state',None,5)
        self.assertEqual(r['counts'][0],{'value':'To Do','count':2})
    def test_refusals_and_bad_fields_are_reported(self):
        with self.assertRaises(c.ConnectionError) as caught:
            a.count_values('m',lambda args:{'successful':False,'error':'start_time is required'},{},'op',None,5)
        self.assertIn('start_time is required',str(caught.exception))
        with patch.object(a,'read_connection',return_value={'account':'ca_test'}):
            for bad in ({'count_by':'a b'},{'count_by':'x','max_pages':0},{'count_by':'x','max_pages':51},{'count_by':'x','max_pages':True}):
                with self.assertRaises(c.ConnectionError):a.execute_read({'provider':'github','slug':'GITHUB_LIST_X','arguments':{},**bad})

class SplitCountTest(unittest.TestCase):
    """A long time range is counted a day at a time, busy windows are halved, and the evidence comes back."""
    def service(self,per_hour,page=10):
        """A fake activity log: per_hour(hour) events in each hour, served page by page, oldest first."""
        import datetime as dt
        calls=[]
        def at(text):return dt.datetime.fromisoformat(text.replace('Z','+00:00'))
        def fetch(args):
            calls.append(args)
            if 'next_cursor' in args:start,end,offset=args['next_cursor'].split('|');start,end,offset=at(start),at(end),int(offset)
            else:start,end,offset=at(args['start_time']),at(args['end_time']),0
            events=[];hour=start
            while hour<end:
                h=int((hour-at('2026-11-04T00:00:00Z')).total_seconds()//3600)
                events+=[{'operation_name':{'value':'listKeys' if i%3 else 'write'}} for i in range(per_hour(h))]
                hour+=dt.timedelta(hours=1)
            chunk=events[offset:offset+page];more=offset+page<len(events)
            token=f"{start.isoformat()}|{end.isoformat()}|{offset+page}".replace('+00:00','Z') if more else None
            return {'successful':True,'data':{'data':{'events':chunk,'has_more':more,'next_cursor':token}}}
        return fetch,calls
    def count(self,fetch,max_pages=30,start='2026-11-04T00:00:00Z',end='2026-11-11T00:00:00Z'):
        return a.count_values('azure_monitor_activity_log',fetch,{'start_time':start,'end_time':end,'fields':['operation_name']},
                              'operation_name','next_cursor',max_pages,('start_time','end_time'),'AZURE_MONITOR_ACTIVITY_LOG_LIST_EVENTS')
    def test_a_week_is_counted_day_by_day_with_evidence(self):
        fetch,_=self.service(lambda h:6,page=20)  # 144 events a day, 8 pages
        r=self.count(fetch)
        self.assertTrue(r['complete']);self.assertEqual(r['records_counted'],7*144)
        self.assertEqual(r['counts'][0],{'value':'listKeys','count':7*96})
        self.assertEqual([w['start'][:10] for w in r['windows']],['2026-11-0%d'%d for d in range(4,10)]+['2026-11-10'])
        self.assertTrue(all(w['complete'] for w in r['windows']))
        self.assertEqual(r['range'],{'start':'2026-11-04T00:00:00Z','end':'2026-11-11T00:00:00Z'})
        self.assertIn('counted_at',r);self.assertEqual(r['action'],'AZURE_MONITOR_ACTIVITY_LOG_LIST_EVENTS')
    def test_a_busy_day_is_halved_until_complete(self):
        fetch,_=self.service(lambda h:40 if 24<=h<48 else 1,page=20)  # day 2: 960 events, 48 pages
        r=self.count(fetch,max_pages=30)
        self.assertTrue(r['complete']);self.assertEqual(r['records_counted'],960+6*24)
        busy=[w for w in r['windows'] if w['start'].startswith('2026-11-05')]
        self.assertGreater(len(busy),1);self.assertTrue(all(w['complete'] for w in busy))
    def test_page_budget_gives_partial_counts_that_say_what_is_missing(self):
        fetch,_=self.service(lambda h:100)  # far more than one count can read
        r=self.count(fetch,max_pages=50)
        self.assertFalse(r['complete']);self.assertLessEqual(r['pages_read'],a.COUNT_BUDGET)
        self.assertIn('partial',r['note']);self.assertIn('Unfinished:',r['note'])
    def test_reads_without_a_time_range_are_counted_as_before(self):
        fetch,calls=self.service(lambda h:6)
        r=a.count_values('m',fetch,{'start_time':'2026-11-04T00:00:00Z','end_time':'2026-11-04T05:00:00Z'},'operation_name','next_cursor',30)
        self.assertTrue(r['complete']);self.assertEqual(r['records_counted'],30);self.assertEqual(r['windows'],[{'records':30,'pages':3,'complete':True}])

class SchemaCacheTest(unittest.TestCase):
    def test_schema_is_asked_for_once_per_action_and_account(self):
        a._SCHEMAS.clear();calls=[]
        def run(args,**kw):calls.append(args);return {'inputSchema':{'type':'object','properties':{}}}
        with patch.object(a,'read_connection',side_effect=lambda provider,profile=None,label=None:{'account':'ca_'+(label or 'main')}),patch.object(c,'run',side_effect=run):
            for _ in range(3):a.schema({'provider':'github','slug':'GITHUB_LIST_X'})
            a.schema({'provider':'github','slug':'GITHUB_LIST_X','account':'other'})
        self.assertEqual(len(calls),2);a._SCHEMAS.clear()

class DirectStartTest(unittest.TestCase):
    """The DevOps server starts from the copy npx installed when it is the pinned version, else through npx."""
    def test_command(self):
        import azure_devops as ado
        with tempfile.TemporaryDirectory() as home:
            home=Path(home);bin=home/'bin';bin.mkdir();(bin/'npx').write_text('');(bin/'node').write_text('')
            with patch.object(ado.Path,'home',return_value=home):
                self.assertEqual(ado._command(str(bin/'npx')),[str(bin/'npx'),'-y',ado.PACKAGE])
                root=home/'.npm/_npx/abc/node_modules/@azure-devops/mcp';(root/'dist').mkdir(parents=True);(root/'dist/index.js').write_text('')
                (root/'package.json').write_text('{"version":"0.0.1"}')
                self.assertEqual(ado._command(str(bin/'npx'))[0],str(bin/'npx'))  # another version: not used
                (root/'package.json').write_text(json.dumps({'version':ado.PACKAGE.rpartition('@')[2]}))
                self.assertEqual(ado._command(str(bin/'npx')),[str(bin/'node'),str(root/'dist/index.js')])

if __name__=='__main__':unittest.main()
