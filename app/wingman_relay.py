"""Alfred's Wingman pairing/relay contract for the local Scylax dashboard.

Protocol 1 uses the paired browser's shared lane. It does not claim native v2
model isolation. Jobs are dispatched once; an uncertain outcome is never retried.
"""
import hashlib
import hmac
import json
import secrets
import sqlite3
import time
import uuid
import resource_context as context
import wingman_connection as wingman

DATABASE=context.ROOT/'data'/'wingman-relay.db'
SCHEMAS=json.loads((context.ROOT/'wingman_schemas.json').read_text())
PAIR_TTL=600
ONLINE_TTL=180
JOB_TTL=120


class ClosingConnection(sqlite3.Connection):
    def __exit__(self,*args):
        try:return super().__exit__(*args)
        finally:self.close()


def db():
    DATABASE.parent.mkdir(parents=True,exist_ok=True)
    conn=sqlite3.connect(DATABASE,timeout=15,factory=ClosingConnection)
    DATABASE.chmod(0o600)
    conn.row_factory=sqlite3.Row
    conn.executescript('''
      CREATE TABLE IF NOT EXISTS pairings(hash TEXT PRIMARY KEY,access TEXT,expires REAL);
      CREATE TABLE IF NOT EXISTS device(id TEXT PRIMARY KEY,hash TEXT,name TEXT,access TEXT,seen REAL,connected INTEGER,locked INTEGER);
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,device TEXT,profile TEXT,command TEXT,arguments TEXT,fingerprint TEXT,state TEXT,created REAL,expires REAL,result TEXT,error TEXT);
    ''')
    return conn


def digest(value):return hashlib.sha256(value.encode()).hexdigest()
def fingerprint():return digest(json.dumps(wingman.load(),sort_keys=True))


def begin_pairing(access):
    if access not in ('read_only','browser_control'):raise ValueError('Choose read-only or browser-control access.')
    code=secrets.token_urlsafe(24)
    with db() as conn:
        conn.execute('BEGIN IMMEDIATE')
        if conn.execute('SELECT 1 FROM device').fetchone():raise ValueError('Disconnect the paired browser before pairing another.')
        conn.execute('DELETE FROM pairings')
        conn.execute('INSERT INTO pairings VALUES (?,?,?)',(digest(code),access,time.time()+PAIR_TTL))
    return {'pairing_code':code,'expires_in_seconds':PAIR_TTL}


def pair(body):
    code,device,name=body.get('pairing_code'),body.get('device_id'),body.get('device_name','Wingman browser')
    if not isinstance(code,str) or not 20<=len(code)<=128 or not isinstance(device,str) or not 8<=len(device)<=80 or not isinstance(name,str) or not name.strip() or len(name)>100:
        raise ValueError('A valid pairing code, device ID and device name are required.')
    token=secrets.token_urlsafe(32)
    with db() as conn:
        conn.execute('BEGIN IMMEDIATE')
        row=conn.execute('SELECT * FROM pairings WHERE hash=?',(digest(code),)).fetchone()
        if not row or row['expires']<time.time():raise PermissionError('Pairing code is invalid, expired, or already used.')
        if conn.execute('SELECT 1 FROM device').fetchone():raise ValueError('A browser is already paired.')
        conn.execute('DELETE FROM pairings')
        conn.execute('INSERT INTO device VALUES (?,?,?,?,?,0,0)',(device,digest(token),name.strip(),row['access'],time.time()))
    context.audit('operator','wingman.paired',{'name':name.strip()})
    # Return the issued token even if profile setup fails after pairing commits.
    # Losing this response would strand a paired device without its credential.
    try:
        wingman.activate_pairing(row['access'])
        tools_ready=True
    except Exception:
        tools_ready=False
    return {'device_id':device,'device_token':token,'paired':True,'agent_tools_ready':tools_ready}


def status():
    with db() as conn:row=conn.execute('SELECT * FROM device LIMIT 1').fetchone()
    if not row:return {'paired':False,'online':False,'running':False,'extension_connected':False,'locked':False,'status':'not_paired','device_name':''}
    running=time.time()-row['seen']<=ONLINE_TTL
    online=running and bool(row['connected']) and not row['locked']
    return {'paired':True,'device_name':row['name'],'device_access':row['access'],
            'online':online,'running':running,'extension_connected':bool(row['connected']),'locked':bool(row['locked']),
            'status':'bridge_offline' if not running else 'locked' if row['locked'] else 'connected' if online else 'extension_offline',
            'protocol_version':1,'multi_model_isolation_ready':False}


def authenticate(conn,token,device):
    if not isinstance(token,str) or not token or len(token)>256:raise PermissionError('Wingman device authentication failed.')
    row=conn.execute('SELECT * FROM device WHERE id=?',(device,)).fetchone()
    if not row or not hmac.compare_digest(row['hash'],digest(token)):raise PermissionError('Wingman device authentication failed.')
    return row


def maintain(conn):
    now=time.time()
    conn.execute("UPDATE jobs SET state=CASE WHEN state='assigned' THEN 'uncertain' ELSE 'expired' END WHERE state IN ('queued','assigned') AND expires<?",(now,))
    conn.execute("UPDATE jobs SET state=CASE WHEN state='assigned' THEN 'uncertain' ELSE 'cancelled' END WHERE state IN ('queued','assigned') AND fingerprint!=?",(fingerprint(),))
    conn.execute("DELETE FROM jobs WHERE created<? AND state NOT IN ('queued','assigned')",(now-86400,))


def permitted(cfg,device_access):
    if cfg.get('mode')!='remote' or cfg.get('paused'):return set()
    return wingman.READ|(wingman.CONTROL if cfg.get('access')=='full' and device_access=='browser_control' else set())


def validate(command,args):
    if command not in SCHEMAS or not isinstance(args,dict) or len(json.dumps(args).encode())>512000:
        raise ValueError('Wingman command or arguments are invalid.')
    schema=SCHEMAS[command]
    if set(args)-set(schema['properties']) or any(key not in args for key in schema.get('required',[])):
        raise ValueError('Use the documented browser fields. Session and route fields are assigned by Scylax.')
    for key,value in args.items():
        definition=schema['properties'][key];kind=definition.get('type')
        if kind=='integer' and (isinstance(value,bool) or not isinstance(value,int) or value<0):raise ValueError(key+' must be a non-negative integer.')
        if kind=='string' and (not isinstance(value,str) or not value.strip()):raise ValueError(key+' must be text.')
        if kind=='boolean' and not isinstance(value,bool):raise ValueError(key+' must be a boolean.')
        if kind=='object' and not isinstance(value,dict):raise ValueError(key+' must be an object.')
        if kind=='array' and not isinstance(value,list):raise ValueError(key+' must be a list.')
        if 'enum' in definition and value not in definition['enum']:raise ValueError(key+' is invalid.')
    if command in ('browser_click','browser_form_input') and not any(args.get(key) for key in ('ref','selector','coordinate')):
        raise ValueError('Choose a browser element by ref, selector or coordinates.')
    if command=='browser_act' and args['action'].get('operation') not in ('click','fill','select','hover','scroll'):
        raise ValueError('Choose a supported browser operation.')


def enqueue(profile,command,args):
    validate(command,args)
    cfg=wingman.load()
    if profile not in cfg.get('agents',[]):raise ValueError('Wingman is not assigned to this agent.')
    key=uuid.uuid4().hex;now=time.time()
    with db() as conn:
        conn.execute('BEGIN IMMEDIATE');maintain(conn)
        device=conn.execute('SELECT * FROM device LIMIT 1').fetchone()
        if not device or command not in permitted(cfg,device['access']):raise ValueError('This browser operation is not allowed by the current grants.')
        if now-device['seen']>ONLINE_TTL or not device['connected'] or device['locked']:raise ValueError('Connect and unlock the paired browser before using browser tools.')
        if conn.execute("SELECT COUNT(*) FROM jobs WHERE state IN ('queued','assigned')").fetchone()[0]>=50:raise ValueError('The browser already has too many pending requests.')
        conn.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?,?,?,?)',(key,device['id'],profile,command,json.dumps(args),fingerprint(),'queued',now,now+JOB_TTL,None,None))
    return key


def call(profile,command,args):
    key=enqueue(profile,command,args)
    deadline=time.monotonic()+JOB_TTL
    while time.monotonic()<deadline:
        with db() as conn:
            maintain(conn);row=conn.execute('SELECT * FROM jobs WHERE id=?',(key,)).fetchone()
        if row and row['state']=='done':
            if row['error']:raise ValueError(row['error'])
            return json.loads(row['result'])
        if not row or row['state'] not in ('queued','assigned'):break
        time.sleep(.2)
    with db() as conn:conn.execute("UPDATE jobs SET state=CASE WHEN state='assigned' THEN 'uncertain' ELSE 'expired' END WHERE id=? AND state IN ('queued','assigned')",(key,))
    raise ValueError('Browser result is uncertain or expired. Check the browser before preparing another action; this request will not be retried.')


def next_job(token,query):
    try:wait=min(25,max(0,int(query.get('wait',0))))
    except (ValueError,TypeError):wait=0
    deadline=time.monotonic()+wait
    while True:
        with db() as conn:
            conn.execute('BEGIN IMMEDIATE');device=authenticate(conn,token,query.get('device_id'));maintain(conn)
            connected=query.get('connected')=='1';locked=query.get('locked')=='1'
            conn.execute('UPDATE device SET seen=?,connected=?,locked=? WHERE id=?',(time.time(),int(connected),int(locked),device['id']))
            allowed=permitted(wingman.load(),device['access'])
            row=conn.execute("SELECT * FROM jobs WHERE device=? AND state='queued' ORDER BY created LIMIT 1",(device['id'],)).fetchone() if connected and not locked and allowed else None
            if row and row['command'] in allowed:
                conn.execute("UPDATE jobs SET state='assigned' WHERE id=? AND state='queued'",(row['id'],))
            else:row=None
        if row:return {'protocol_version':1,'job':{'id':row['id'],'command':row['command'],'arguments':json.loads(row['arguments'])}}
        if time.monotonic()>=deadline:return {'protocol_version':1,'job':None,'poll_after_ms':1000}
        time.sleep(.25)


def complete(token,body):
    if body.get('protocol_version',1)!=1:raise ValueError('This connection supports relay protocol 1.')
    result=json.dumps(body.get('result'),ensure_ascii=False);error=body.get('error')
    if len(result.encode())>5_000_000 or (error is not None and (not isinstance(error,str) or len(error)>2000)):
        raise ValueError('Browser result is too large or invalid.')
    with db() as conn:
        conn.execute('BEGIN IMMEDIATE');device=authenticate(conn,token,body.get('device_id'));maintain(conn)
        changed=conn.execute("UPDATE jobs SET state='done',result=?,error=? WHERE id=? AND device=? AND state='assigned' AND expires>=?",(result,error,body.get('id'),device['id'],time.time())).rowcount
        if not changed:raise ValueError('This browser request is no longer active. It will not be retried.')
    return {'accepted':True}


def disconnect():
    with db() as conn:
        conn.execute('DELETE FROM pairings');conn.execute('DELETE FROM device')
        conn.execute("UPDATE jobs SET state=CASE WHEN state='assigned' THEN 'uncertain' ELSE 'cancelled' END WHERE state IN ('queued','assigned')")
    return {'paired':False,'online':False}


def set_access(access):
    if access not in ('read_only','browser_control'):raise ValueError('Choose a valid browser access level.')
    with db() as conn:
        conn.execute('UPDATE device SET access=?',(access,))
        maintain(conn)


CLIENT_PATHS={'/api/integrations/wingman/pair','/api/integrations/wingman/device/next','/api/integrations/wingman/device/result'}


def handle(req,method,path):
    try:
        auth=req.headers.get('Authorization','')
        token=auth[7:] if auth.lower().startswith('bearer ') else ''
        if method=='GET' and path.endswith('/device/next'):
            body={key:values[0] for key,values in req._query().items()}
            result=next_job(token,body)
        elif method=='POST' and path in CLIENT_PATHS:
            raw,error=req._read_body()
            if error:raise ValueError(error)
            body=json.loads(raw)
            if not isinstance(body,dict):raise ValueError('Body must be a JSON object.')
            result=pair(body) if path.endswith('/pair') else complete(token,body) if path.endswith('/device/result') else None
            if result is None:raise ValueError('Unsupported Wingman route.')
        else:raise ValueError('Unsupported Wingman route.')
        req._send(200,result)
    except PermissionError as exc:req._send(401,{'error':str(exc)})
    except (ValueError,TypeError) as exc:req._send(400,{'error':str(exc)[:250]})
    except Exception:req._send(500,{'error':'Wingman relay request failed. No browser action was retried.'})
