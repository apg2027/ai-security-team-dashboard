"""Scoped connector actions and a durable, one-use owner review queue."""
import hashlib
import json
import sqlite3
import time
import uuid
from pathlib import Path
import connections as c

DATABASE=c.context.DATA_DIR/'connection-actions.db'
JOBS_PROVIDER='jobsmgr'  # Jobs Manager changes share this review queue; see jobs_tools.py

class ClosingConnection(sqlite3.Connection):
    def __exit__(self,*args):
        try:return super().__exit__(*args)
        finally:self.close()

def db():
    DATABASE.parent.mkdir(parents=True,exist_ok=True)
    conn=sqlite3.connect(DATABASE,timeout=15,factory=ClosingConnection)
    conn.row_factory=sqlite3.Row
    conn.execute('CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, created REAL, expires REAL, status TEXT, provider TEXT, profile TEXT, slug TEXT, payload TEXT, fingerprint TEXT, summary TEXT, result TEXT, account_label TEXT)')
    columns=[column[1] for column in conn.execute('PRAGMA table_info(actions)')]
    if 'account_label' not in columns:
        conn.execute('ALTER TABLE actions ADD COLUMN account_label TEXT')
    if 'dismissed' not in columns:  # when the owner cleared a handled request from the review list
        conn.execute('ALTER TABLE actions ADD COLUMN dismissed REAL')
    conn.execute("UPDATE actions SET status='expired' WHERE status='pending' AND expires<?",(time.time(),));conn.commit()
    DATABASE.chmod(0o600)
    return conn

def read_connection(provider,profile=None,label=None):
    """connection() for reads: trust a recent account list, but confirm with Composio before refusing."""
    try:return connection(provider,profile,label,fresh=False)
    except c.ConnectionError:return connection(provider,profile,label)

def connection(provider,profile=None,label=None,fresh=True):
    """The connection as the labelled account, or the main account when no label is given."""
    if provider not in c.providers():raise c.ConnectionError('Unknown connection.')
    row=c.load().get(provider,{})
    if not row or row.get('paused') or row.get('removed'):raise c.ConnectionError('Connection is not available.')
    if profile is not None:
        if profile not in row.get('agents',[]):raise c.ConnectionError('This agent is not assigned to this connection.')
        if provider in ('gmail','googlecalendar') and profile not in ('default','assistant'):raise c.ConnectionError('Mail and calendar are limited to Atlas and Assistant.')
    if provider=='azure_devops':
        import azure_devops
        org=azure_devops.organization(row)
        if not azure_devops.has_token(org):raise c.ConnectionError(azure_devops.token_help(org))
        return row
    module=c.native(provider)
    if module:
        if not module.ready(row):raise c.ConnectionError(module.setup_help(row))
        return row
    if provider!='obsidian':
        catalog=c.accounts(True) if fresh else c.accounts_for_read()
        account=c.selected(provider,c.load(),catalog)
        if not account or account['status']!='ACTIVE' or account['id']!=row.get('account'):raise c.ConnectionError('Selected account is unavailable. Refresh and save the connection.')
        view=c.account_view(provider,row,label)
        if not any(a['id']==view['account'] and a['status']=='ACTIVE' for a in c.safe_accounts(provider,catalog)):raise c.ConnectionError('That account is unavailable. Refresh and save the connection.')
        if profile is not None and view.get('access')=='home_only':raise c.ConnectionError('This account is not available to agents.')
        return view
    elif not row.get('vault'):raise c.ConnectionError('Select a vault first.')
    return row

def fingerprint(row):
    return hashlib.sha256(json.dumps(row,sort_keys=True).encode()).hexdigest()

def slug_for(provider,slug):
    if provider=='obsidian':
        if slug not in ('OBSIDIAN_WRITE_NOTE','OBSIDIAN_DELETE_NOTE'):raise c.ConnectionError('Unsupported vault action.')
    elif not isinstance(slug,str) or not __import__('re').fullmatch(provider.upper()+r'_[A-Z0-9_]{1,160}',slug):raise c.ConnectionError('Choose an action belonging to this connection.')
    return slug

def search(body,profile=None):
    provider=body.get('provider');read_connection(provider,profile,body.get('account'))
    query=body.get('query','')
    if not isinstance(query,str) or not 1<=len(query.strip())<=1000:raise c.ConnectionError('Enter a search of 1–1000 characters.')
    if provider=='obsidian':return {'tools':[{'slug':'OBSIDIAN_WRITE_NOTE','description':'Create or update a note'},{'slug':'OBSIDIAN_DELETE_NOTE','description':'Archive a note'}]}
    if provider=='azure_devops':
        import azure_devops
        return azure_devops.search(read_connection(provider,profile),query)
    if c.native(provider):
        return c.native(provider).search(read_connection(provider,profile),query)
    raw=c.run(['search',query,'--toolkits',provider])
    slugs=[]
    def collect(value):
        if isinstance(value,dict):
            for key,item in value.items():
                if key in ('primary_tool_slugs','related_tool_slugs') and isinstance(item,list):
                    for slug in item:
                        if isinstance(slug,str) and slug.startswith(provider.upper()+'_') and slug not in slugs:slugs.append(slug)
                elif key in ('slug','tool_slug') and isinstance(item,str) and item.startswith(provider.upper()+'_') and item not in slugs:slugs.append(item)
                elif isinstance(item,(dict,list)):collect(item)
        elif isinstance(value,list):
            for item in value:collect(item)
    collect(raw)
    return {'tools':[{'slug':slug,'description':slug[len(provider)+1:].replace('_',' ').title()} for slug in slugs[:30]]}


def schema(body,profile=None):
    provider=body.get('provider');read_connection(provider,profile);slug=slug_for(provider,body.get('slug'))
    if provider=='obsidian':return {'slug':slug,'inputSchema':{'type':'object','properties':{'path':{'type':'string'},'text':{'type':'string'},'version':{'type':['string','null']}},'required':['path','version']+(['text'] if slug.endswith('WRITE_NOTE') else []),'additionalProperties':False}}
    if provider=='azure_devops':
        import azure_devops
        return azure_devops.schema(read_connection(provider,profile),slug)
    if c.native(provider):
        return c.native(provider).schema(read_connection(provider,profile),slug)
    account=read_connection(provider,profile,body.get('account'))['account']
    # An action's schema does not change from call to call, and asking for it costs a second on every read.
    cached=_SCHEMAS.get((slug,account))
    if cached and time.monotonic()-cached[0]<SCHEMA_SECONDS:return {'slug':slug,'inputSchema':cached[1]}
    result=c.run(['execute',slug,'--get-schema','--account',account])
    if not isinstance(result,dict) or not isinstance(result.get('inputSchema'),dict):raise c.ConnectionError('Action schema was not returned.')
    _SCHEMAS[(slug,account)]=(time.monotonic(),result['inputSchema'])
    return {'slug':slug,'inputSchema':result['inputSchema']}

_SCHEMAS={}
SCHEMA_SECONDS=600
# Zoho Mail puts a resource name before its read verb. Keep exact exceptions:
# accepting a read verb anywhere in a slug could also admit write operations.
RESOURCE_PREFIXED_READS=frozenset({
    'ZOHO_MAIL_ACCOUNTS_LIST_ACCOUNTS','ZOHO_MAIL_FOLDERS_LIST_FOLDERS',
    'ZOHO_MAIL_MESSAGES_LIST_EMAILS','ZOHO_MAIL_MESSAGES_GET_MESSAGE_CONTENT',
})

def execute_read(body,profile=None):
    """Use Alfred's read-action allowlist, with this connection's exact account.

    With count_by, the result is not the records but how many have each value of that field, across every page
    (up to max_pages): agents in Kanban runs cannot run code, so they cannot reliably tally hundreds of records."""
    provider=body.get('provider');row=read_connection(provider,profile,body.get('account'))
    slug=slug_for(provider,body.get('slug'))
    action=slug[len(provider)+1:]
    payload=body.get('arguments',{})
    if not isinstance(payload,dict) or len(json.dumps(payload).encode())>100000:
        raise c.ConnectionError('Read arguments must be an object under 100 KB.')
    count_by=body.get('count_by')
    if count_by is not None and (not isinstance(count_by,str) or not __import__('re').fullmatch(r'[A-Za-z0-9_@$-]+(?:\.[A-Za-z0-9_@$-]+){0,4}',count_by)):
        raise c.ConnectionError('count_by is a field name; use dots for a nested field, for example operation_name or category.value.')
    max_pages=body.get('max_pages',COUNT_PAGES)
    if isinstance(max_pages,bool) or not isinstance(max_pages,int) or not 1<=max_pages<=COUNT_PAGES_MAX:
        raise c.ConnectionError(f'max_pages is a number from 1 to {COUNT_PAGES_MAX}.')
    if provider=='azure_devops':
        # DevOps tool names do not say GET or LIST, so the read list in azure_devops.py decides.
        import azure_devops
        if not azure_devops.is_read(azure_devops.tool_name(slug),payload):
            raise c.ConnectionError('Choose a read action. Changes must use the action review workflow.')
        definition=azure_devops.schema(row,slug)['inputSchema']
        if any(key not in payload for key in definition.get('required',[])):raise c.ConnectionError('Fill in the required read fields.')
        if count_by:return count_values(provider,lambda args:azure_devops.call(row,slug,args),payload,count_by,None,max_pages,None,slug)
        return in_parts({'provider':provider,'data':azure_devops.call(row,slug,payload)},profile)
    module=c.native(provider)
    if module:
        name=module.tool_name(slug)
        if not module.is_read(name):
            raise c.ConnectionError('Choose a read action. Changes must use the action review workflow.')
        if count_by:
            module.check_arguments(slug,payload)
            cursor,times=module.paging(name) if hasattr(module,'paging') else (None,None)
            return count_values(provider,lambda args:module.call(row,slug,args),payload,count_by,cursor,max_pages,times,slug)
        return in_parts({'provider':provider,'data':module.call(row,slug,payload)},profile)
    if provider=='obsidian' or (slug not in RESOURCE_PREFIXED_READS and not __import__('re').match(r'(?:BATCH_)?(?:GET|FETCH|LIST|SEARCH|READ|FIND|RETRIEVE|QUERY|CHECK)(?:_|$)',action)):
        raise c.ConnectionError('Choose a read action. Changes must use the action review workflow.')
    definition=schema({'provider':provider,'slug':slug,'account':body.get('account')},profile)['inputSchema']
    if any(key not in payload for key in definition.get('required',[])):
        raise c.ConnectionError('Fill in the required read fields.')
    if provider=='outlook' and profile is not None:
        from microsoft_comms import scoped_arguments
        try:payload=scoped_arguments(row,payload,definition)
        except (ValueError,AttributeError) as error:raise c.ConnectionError(str(error))
    fetch=lambda args:inline_result(c.run(['execute',slug,'--account',row['account'],'-d',json.dumps(args)],timeout=60))
    if count_by:
        properties=definition.get('properties') or {}
        cursor='next_cursor' if 'next_cursor' in properties else 'cursor' if 'cursor' in properties else None
        times=('start_time','end_time') if {'start_time','end_time'}<=set(properties) else None
        return count_values(provider,fetch,payload,count_by,cursor,max_pages,times,slug)
    return in_parts({'provider':provider,'data':fetch(payload)},profile)

COUNT_PAGES=30  # per window; a busy day is about 20 pages, and a window that needs more is halved
COUNT_PAGES_MAX=50
COUNT_TOP=50

def _records(value):
    """The biggest list of records in a result, and the object holding it (where a next_cursor sits)."""
    if isinstance(value,str):
        value=_json_inside(value)
    best=([],None);queue=[value]
    while queue:
        node=queue.pop(0)
        if isinstance(node,dict):
            for item in node.values():
                if isinstance(item,list) and item and all(isinstance(x,dict) for x in item) and len(item)>len(best[0]):best=(item,node)
                if isinstance(item,(dict,list)):queue.append(item)
                elif isinstance(item,str) and item.lstrip()[:2] in ('<<','{"','[{'):queue.append(_json_inside(item))  # DevOps text results
        elif isinstance(node,list):
            if node and all(isinstance(x,dict) for x in node) and len(node)>len(best[0]):best=(node,None)
            queue.extend(x for x in node if isinstance(x,(dict,list)))
    return best

def _json_inside(text):
    """JSON from a text result, including Azure DevOps' "untrusted content" envelope around it."""
    if not isinstance(text,str) or len(text)>5000000:return None
    for start in (i for i,ch in enumerate(text) if ch in '[{'):
        try:return json.JSONDecoder().raw_decode(text[start:])[0]
        except ValueError:continue
    return None

def _value(record,field):
    node=record
    for part in field.split('.'):
        if not isinstance(node,dict) or part not in node:return '(missing)'
        node=node[part]
    if isinstance(node,dict):
        for key in ('value','displayName','name','id'):
            if isinstance(node.get(key),(str,int,float)):return str(node[key])
        return json.dumps(node,sort_keys=True)[:200]
    if node is None or node=='':return '(empty)'
    return str(node)[:200] if not isinstance(node,list) else json.dumps(node)[:200]

COUNT_BUDGET=90      # pages in one count, across all its windows: about 3 seconds a page, inside Hermes's 300
COUNT_WINDOW=86400   # a range longer than a day is counted a day at a time
COUNT_SPLITS=4       # a day still too big is halved, at most this many times
COUNT_EVIDENCE=60    # windows listed in the result

def _when(text):
    import datetime as dt
    if not isinstance(text,str):return None
    try:return dt.datetime.fromisoformat(text.strip().replace('Z','+00:00')).astimezone(dt.timezone.utc)
    except ValueError:return None

def _stamp(moment):
    return moment.strftime('%Y-%m-%dT%H:%M:%SZ')

COUNT_WORKERS=4      # day windows counted at once

def _count_pass(fetch,payload,field,cursor_field,page_cap,counts,take=None):
    """One window: follow next_cursor up to page_cap pages, adding to counts. take() is asked before each page
    and refuses when the whole count's page budget is spent. Returns records, pages, complete, sample."""
    records=0;pages=0;sample=None;args=payload
    while True:
        if take and not take():return records,pages,False,sample
        result=fetch(args);pages+=1
        if isinstance(result,dict) and result.get('successful') is False:
            raise c.ConnectionError('The service refused the request: '+str(result.get('error') or 'no reason given')[:400])
        rows,holder=_records(result)
        for record in rows:
            key=_value(record,field);counts[key]=counts.get(key,0)+1
        records+=len(rows);sample=sample or (sorted(rows[0])[:30] if rows else None)
        token=holder.get('next_cursor') if isinstance(holder,dict) else None
        if not token or (isinstance(holder,dict) and holder.get('has_more') is False):return records,pages,True,sample
        if not cursor_field or pages>=page_cap:return records,pages,False,sample
        args={'next_cursor':token} if cursor_field=='next_cursor' else {**payload,'cursor':token}

def count_values(provider,fetch,payload,field,cursor_field,max_pages,time_fields=None,slug=None):
    """Counts per value of field across every record, with the evidence a reviewer needs to trust them.

    When the read takes a time range (time_fields names its start and end), a range longer than a day is counted a
    day at a time, several days at once, and a window that still does not finish within max_pages is halved and
    counted again, so the totals come out complete without the agent splitting anything. Each window's start, end,
    records and pages are returned, with when the count was taken."""
    import datetime as dt
    import threading
    from concurrent.futures import ThreadPoolExecutor
    windows=[None]
    start_key,end_key=time_fields or (None,None)
    first,last=(_when(payload.get(start_key)),_when(payload.get(end_key))) if start_key else (None,None)
    if first and last and last>first:
        windows=[];cursor=first
        while cursor<last:
            nxt=min(cursor+dt.timedelta(seconds=COUNT_WINDOW),last);windows.append((cursor,nxt,0));cursor=nxt
    lock=threading.Lock();spent=[0]
    def take():
        with lock:
            if spent[0]>=COUNT_BUDGET:return False
            spent[0]+=1;return True
    def count_window(window):
        """One day (or the whole read): its finished pieces, halving while a piece is too big. Returns rows of
        (window, records, pages, complete, counts, sample)."""
        rows=[];stack=[window]
        while stack:
            piece=stack.pop(0)
            args=payload if piece is None else {**payload,start_key:_stamp(piece[0]),end_key:_stamp(piece[1])}
            trial={}
            got,used,done,sample=_count_pass(fetch,args,field,cursor_field,max_pages,trial,take)
            with lock:left=COUNT_BUDGET-spent[0]
            if not done and piece is not None and piece[2]<COUNT_SPLITS and used>=max_pages and left>0:
                middle=piece[0]+(piece[1]-piece[0])/2
                stack[0:0]=[(piece[0],middle,piece[2]+1),(middle,piece[1],piece[2]+1)]  # count the halves next, in order
                continue
            rows.append((piece,got,used,done,trial,sample))
        return rows
    if len(windows)>1:
        with ThreadPoolExecutor(max_workers=COUNT_WORKERS) as pool:results=[row for rows in pool.map(count_window,windows) for row in rows]
    else:results=count_window(windows[0])
    counts={};records=0;sample=None;evidence=[];partial=[]
    for piece,got,used,done,trial,first_sample in results:  # pool.map keeps the windows in order
        for key,n in trial.items():counts[key]=counts.get(key,0)+n
        records+=got;sample=sample or first_sample
        entry={'records':got,'pages':used,'complete':done}
        if piece is not None:entry={'start':_stamp(piece[0]),'end':_stamp(piece[1]),**entry}
        evidence.append(entry)
        if not done:partial.append(piece)
    pages=spent[0]
    complete=not partial
    ranked=sorted(counts.items(),key=lambda kv:(-kv[1],kv[0]))
    out={'provider':provider,**({'action':slug} if slug else {}),'count_by':field,
         'counted_at':_stamp(dt.datetime.now(dt.timezone.utc)),'records_counted':records,'pages_read':pages,
         'complete':complete,'distinct_values':len(ranked),'counts':[{'value':k,'count':n} for k,n in ranked[:COUNT_TOP]],
         'windows':evidence[:COUNT_EVIDENCE]}
    if first and last:out['range']={'start':_stamp(first),'end':_stamp(last)}
    notes=[]
    if len(ranked)>COUNT_TOP:notes.append(f'Showing the top {COUNT_TOP} of {len(ranked)} values.')
    if len(evidence)>COUNT_EVIDENCE:notes.append(f'Listing the first {COUNT_EVIDENCE} of {len(evidence)} windows.')
    if not complete:
        missing=[w for w in partial if w is not None]
        where=(' Unfinished: '+', '.join(f'{_stamp(w[0])} to {_stamp(w[1])}' for w in missing[:10])+'.') if missing else ''
        notes.append(f'These counts are partial: {pages} pages read, the limit for one count.{where} Count the unfinished part separately with its own start_time and end_time.' if pages>=COUNT_BUDGET
                     else f'These counts are partial: more pages remain.{where} Narrow the request or raise max_pages (up to {COUNT_PAGES_MAX}).')
    if notes:out['note']=' '.join(notes)
    if not records:out['note']='No list of records was found in the result. Run the read without count_by to see its shape.'
    elif counts.get('(missing)')==records:out['note']=f'No record has the field {field}. Fields on the first record: '+', '.join(sample or [])
    return out

INLINE_LIMIT=2000000  # characters read back from a saved result; past this it is cut, with a note

def inline_result(result):
    """A large result arrives as a path to a file Composio saved; agents cannot open it, so put its contents in.

    Only a file in Composio's own folder under the temp directory is read. in_parts() then splits anything bigger than
    an agent can take in one reply; only a result past INLINE_LIMIT is cut, with a note saying how to ask for less."""
    if not isinstance(result,dict) or not result.get('storedInFile'):return result
    import tempfile
    root=(Path(tempfile.gettempdir())/'composio').resolve()
    try:
        path=Path(str(result.get('outputFilePath') or '')).resolve(strict=True)
        if root not in path.parents or not path.is_file():raise OSError
        text=path.read_text(encoding='utf-8',errors='replace')
    except OSError:
        return {'successful':result.get('successful'),'error':'The result was too large to return and could not be read back. Narrow the request: fewer fields, a shorter time range, or a filter.'}
    try:text=json.dumps(json.loads(text),ensure_ascii=False,separators=(',',':'))
    except ValueError:pass
    inlined={'successful':result.get('successful',True)}
    if len(text)>INLINE_LIMIT:
        inlined.update(data=text[:INLINE_LIMIT],truncated=True,note=f'Result cut at {INLINE_LIMIT:,} of {len(text):,} characters. For complete figures, narrow the request (fewer fields, a shorter time range, a filter) or page through it.')
    else:
        try:inlined['data']=json.loads(text)
        except ValueError:inlined['data']=text
    return inlined


# Hermes saves any MCP tool result over 50,000 characters to a file and shows the agent a 1,500-character preview,
# which an agent in a Kanban run cannot read past. So a bigger read result is kept here and handed over in parts.
PART_CHARS=30000  # about 32,000 once escaped for the agent: well under the 50,000 cap
PARTS_DIR=c.context.DATA_DIR/'connection-results'
PARTS_KEEP_SECONDS=3600

def in_parts(result,profile=None):
    text=json.dumps(result,ensure_ascii=False,separators=(',',':'))
    if len(text)<=PART_CHARS:return result
    PARTS_DIR.mkdir(parents=True,exist_ok=True);PARTS_DIR.chmod(0o700)
    now=time.time()
    for old in PARTS_DIR.glob('*.json'):
        try:
            if now-old.stat().st_mtime>PARTS_KEEP_SECONDS:old.unlink()
        except OSError:pass
    key=uuid.uuid4().hex;path=PARTS_DIR/(key+'.json')
    path.write_text(json.dumps({'profile':profile or 'operator','text':text}),encoding='utf-8');path.chmod(0o600)
    parts=-(-len(text)//PART_CHARS)
    return {'result_id':key,'part':1,'parts':parts,'text':text[:PART_CHARS],
            'note':f'This result is {len(text):,} characters, split into {parts} parts. "text" is part 1. Read parts 2 to {parts} with scylax_connection_result_part (result_id, part); together they are one JSON text. Kept for one hour.'}

def result_part(body,profile=None):
    key=body.get('result_id');part=body.get('part')
    if not isinstance(key,str) or not __import__('re').fullmatch(r'[0-9a-f]{32}',key):raise c.ConnectionError('Use the result_id from the earlier read.')
    if isinstance(part,bool) or not isinstance(part,int) or part<1:raise c.ConnectionError('Choose a part number from 1.')
    try:saved=json.loads((PARTS_DIR/(key+'.json')).read_text(encoding='utf-8'))
    except (OSError,ValueError):raise c.ConnectionError('That result has expired or does not exist. Run the read again.') from None
    if saved.get('profile')!=(profile or 'operator'):raise c.ConnectionError('That result belongs to another agent.')
    text=saved['text'];parts=-(-len(text)//PART_CHARS)
    if part>parts:raise c.ConnectionError(f'This result has {parts} parts.')
    return {'result_id':key,'part':part,'parts':parts,'text':text[(part-1)*PART_CHARS:part*PART_CHARS]}

def validate(body,profile=None):
    if not isinstance(body,dict):raise c.ConnectionError('Action must be an object.')
    provider=body.get('provider')
    linked=c.linked_accounts(provider) if provider in c.MULTI_ACCOUNT else []
    # With several accounts, an agent must say which one, so a change cannot land on the wrong calendar or inbox.
    if profile is not None and len(linked)>1 and not body.get('account'):raise c.ConnectionError('Say which account to use: '+', '.join(a['label'] for a in linked)+'.')
    row=connection(provider,profile,body.get('account'))
    if row.get('access','read_only') in ('read_only','home_only'):raise c.ConnectionError('This connection is read only. Change its access level before requesting actions.')
    slug=slug_for(provider,body.get('slug'));payload=body.get('arguments',{})
    if not isinstance(payload,dict) or len(json.dumps(payload,sort_keys=True).encode())>100000:raise c.ConnectionError('Action arguments must be an object under 100 KB.')
    summary=body.get('summary') or slug.replace('_',' ').title()
    if not isinstance(summary,str) or len(summary)>500:raise c.ConnectionError('Action description must be under 500 characters.')
    if len(linked)>1:summary=f"{row['label']}: {summary}"  # the review card names the account
    # CLI also validates the complete tool schema immediately before remote execution.
    definition=schema({'provider':provider,'slug':slug,'account':body.get('account')},profile)['inputSchema']
    if provider=='outlook' and profile is not None:
        from microsoft_comms import scoped_arguments
        try:payload=scoped_arguments(row,payload,definition)
        except (ValueError,AttributeError) as error:raise c.ConnectionError(str(error))
    missing=[key for key in definition.get('required',[]) if key not in payload]
    if missing:raise c.ConnectionError('Missing action fields: '+', '.join(missing))
    if provider=='obsidian':note_path(row,payload.get('path'))
    if provider=='azure_devops':__import__('azure_devops').check_arguments(payload)
    module=c.native(provider)
    if module:
        if module.is_read(module.tool_name(slug)):raise c.ConnectionError('That is a read. Run it with scylax_connection_execute_read.')
        module.check_arguments(slug,payload)
    return provider,row,slug,payload,summary

def stage(body,profile=None):
    provider,row,slug,payload,summary=validate(body,profile)
    key=uuid.uuid4().hex;now=time.time();label=body.get('account') or None
    with db() as conn:
        conn.execute('BEGIN IMMEDIATE')
        existing=conn.execute("SELECT id,status FROM actions WHERE provider=? AND profile=? AND slug=? AND payload=? AND fingerprint=? AND created>? AND status NOT IN ('rejected','expired') AND COALESCE(account_label,'')=? ORDER BY created DESC LIMIT 1",(provider,profile or 'operator',slug,json.dumps(payload,sort_keys=True),fingerprint(row),now-3600,label or '')).fetchone()
        if existing:return {'id':existing['id'],'status':existing['status'],'message':'This exact request already exists. Check its status instead of repeating it.'}
        if conn.execute("SELECT COUNT(*) FROM actions WHERE status='pending'").fetchone()[0]>=100:raise c.ConnectionError('Review existing requests before adding more.')
        conn.execute('INSERT INTO actions (id,created,expires,status,provider,profile,slug,payload,fingerprint,summary,result,account_label) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',(key,now,now+3600,'pending',provider,profile or 'operator',slug,json.dumps(payload,sort_keys=True),fingerprint(row),summary,None,label))
    c.context.audit(profile or 'operator','connection.action_requested',{'provider':provider,'id':key,'slug':slug})
    module=c.native(provider)
    if module and module.always_review(slug):
        note=getattr(module,'ALWAYS_REVIEW_NOTE','') or 'This action always needs the owner'
        return {'id':key,'status':'pending','message':note+': ready for review in the Home dashboard popup.'}
    if profile is not None and row.get('access')=='full':return decide({'id':key},'approve',profile=profile)
    return {'id':key,'status':'pending','message':'Ready for review in the Home dashboard popup.'}

def list_actions():
    with db() as conn:
        pending=conn.execute("SELECT * FROM actions WHERE status='pending' ORDER BY created DESC").fetchall()
        recent=conn.execute("SELECT * FROM actions WHERE status!='pending' AND dismissed IS NULL ORDER BY created DESC LIMIT 20").fetchall()
        rows=[*pending,*recent]
    return [{'id':r['id'],'provider':r['provider'],'account':r['account_label'],'profile':r['profile'],'slug':r['slug'],'summary':r['summary'],'status':r['status'],'created':r['created'],'arguments':json.loads(r['payload']),'result':r['result']} for r in rows]

CLEARABLE=('succeeded','failed','rejected','expired','uncertain')

def dismiss(body):
    """Clear handled requests from the review list. The rows stay, so status checks and the audit trail still work.

    A request still waiting or running cannot be cleared: it has to be decided, or finish, first."""
    ids=body.get('ids')
    if body.get('all') is True:ids=None
    elif not isinstance(ids,list) or not 1<=len(ids)<=100 or not all(isinstance(i,str) for i in ids):raise c.ConnectionError('Choose the requests to clear.')
    marks=','.join('?'*len(CLEARABLE))
    with db() as conn:
        if ids is None:cleared=conn.execute(f'UPDATE actions SET dismissed=? WHERE dismissed IS NULL AND status IN ({marks})',(time.time(),*CLEARABLE)).rowcount
        else:cleared=conn.execute(f"UPDATE actions SET dismissed=? WHERE dismissed IS NULL AND status IN ({marks}) AND id IN ({','.join('?'*len(ids))})",(time.time(),*CLEARABLE,*ids)).rowcount
    return {'cleared':cleared}

def decide(body,decision,profile=None):
    if decision not in ('approve','reject'):raise c.ConnectionError('Choose approve or reject.')
    key=body.get('id')
    if not isinstance(key,str):raise c.ConnectionError('Choose a request.')
    conn=db()
    try:
        conn.execute('BEGIN IMMEDIATE')
        action=conn.execute('SELECT * FROM actions WHERE id=?',(key,)).fetchone()
        if not action or action['status']!='pending':raise c.ConnectionError('This request is already handled or expired. It will not run again.')
        if decision=='reject':
            conn.execute("UPDATE actions SET status='rejected' WHERE id=?",(key,));conn.commit();return {'id':key,'status':'rejected'}
        if action['provider']==JOBS_PROVIDER:
            if profile is not None:raise c.ConnectionError('Owner approval is required.')
            conn.execute("UPDATE actions SET status='executing' WHERE id=?",(key,));conn.commit()
            return _run_jobs_change(action)
        requester=None if action['profile']=='operator' else action['profile']
        if profile is not None and (requester!=profile or connection(action['provider'],profile,action['account_label']).get('access')!='full'):raise c.ConnectionError('Owner approval is required.')
        row=connection(action['provider'],requester,action['account_label'])
        if fingerprint(row)!=action['fingerprint'] or row.get('access','read_only') in ('read_only','home_only'):raise c.ConnectionError('Connection access changed. Reject this request and prepare a new one.')
        conn.execute("UPDATE actions SET status='executing' WHERE id=?",(key,));conn.commit()
    except Exception:
        conn.rollback();raise
    finally:conn.close()
    # A request is committed as executing BEFORE invoking the CLI, across all MCP/server processes.
    status='succeeded'
    try:
        payload=json.loads(action['payload'])
        if action['provider']=='obsidian':result=write_note(row,action['slug'],payload)
        elif action['provider']=='azure_devops':
            import azure_devops
            # Only an answer from DevOps saying it failed counts as failed; a lost answer stays uncertain (below).
            try:result=azure_devops.call(row,action['slug'],payload)
            except azure_devops.ToolFailed as e:status='failed';result={'error':str(e)}
        elif c.native(action['provider']):
            module=c.native(action['provider'])
            # A refusal from the service (or a guard here, such as an admin account) means it did not happen;
            # a lost answer stays uncertain (below).
            try:result=module.call(row,action['slug'],payload)
            except module.Unanswered:raise
            except c.ConnectionError as e:status='failed';result={'error':str(e)}
        else:
            result=c.run(['execute',action['slug'],'--account',row['account'],'-d',json.dumps(payload,sort_keys=True)],timeout=90)
            if isinstance(result,dict) and (result.get('successful') is False or result.get('error')):status='failed'
        output=json.dumps(result,ensure_ascii=False)
    except Exception:
        status='uncertain';output='The action did not return a confirmed result. Check the service before preparing another request. This request will not be retried.'
    with db() as conn:conn.execute('UPDATE actions SET status=?,result=? WHERE id=?',(status,output[:150000],key))
    c.context.audit('operator' if profile is None else profile,'connection.action_'+status,{'provider':action['provider'],'id':key,'slug':action['slug']})
    return {'id':key,'status':status,'result':output}

def _run_jobs_change(action):
    """An approved Jobs Manager change. It is already committed as executing, so it can only run once."""
    import jobs_tools
    key=action['id']
    def finish(status,output):
        with db() as conn:conn.execute('UPDATE actions SET status=?,result=? WHERE id=?',(status,output[:150000],key))
        c.context.audit('operator','connection.action_'+status,{'provider':action['provider'],'id':key,'slug':action['slug']})
    return jobs_tools.run_approved(key,action['slug'],json.loads(action['payload']),finish)

def note_path(row,rel):
    if not isinstance(rel,str) or not rel or '\\' in rel:raise c.ConnectionError('Choose a Markdown note path.')
    path=Path(rel);root=Path(row['vault'])
    if root.is_symlink() or not (root/'.obsidian').is_dir():raise c.ConnectionError('Vault is unavailable.')
    if path.is_absolute() or any(p.startswith('.') for p in path.parts) or path.suffix.lower()!='.md':raise c.ConnectionError('Choose a relative Markdown note path.')
    resolved=(root/path).resolve()
    if root.resolve() not in resolved.parents:raise c.ConnectionError('Note must stay inside the vault.')
    return resolved

def write_note(row,slug,payload):
    path=note_path(row,payload['path'])
    version=hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None
    if version!=payload.get('version'):raise c.ConnectionError('Note changed since it was opened; prepare a fresh request.')
    if slug=='OBSIDIAN_WRITE_NOTE':
        text=payload.get('text')
        if not isinstance(text,str):raise c.ConnectionError('Note text is required.')
        c.write_with_backup(path,text)
    else:
        if not path.exists():raise c.ConnectionError('Note no longer exists.')
        archive=c.context.DATA_DIR/'archived-notes'/uuid.uuid4().hex/path.name
        c.write_with_backup(archive,path.read_text());path.unlink()
    return {'path':payload['path'],'saved':slug=='OBSIDIAN_WRITE_NOTE','archived':slug=='OBSIDIAN_DELETE_NOTE'}
