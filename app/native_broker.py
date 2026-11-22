"""Staging-only, profile-scoped Unix RPC for cloud-native connector tools.

Hermes filters stdio environments. Keep Azure platform credentials in the dashboard
process; helpers receive only an opaque local capability for their configured profile.
The same connection/action permission checks run here as in the regular MCP helper.
No owner approval, credential-management or arbitrary HTTP operation is exposed.
"""
import hmac
import json
import os
import secrets
import socket
import socketserver
import stat
import tempfile
import threading
from pathlib import Path

LIMIT=120000
NATIVE={'microsoft_security','azure_devops'}
LOCK=threading.RLock()


def key_path(data):
    return Path(data).parent/'native-connection-keys.json'


def _keys(data):
    path=key_path(data)
    if path.is_symlink():raise ValueError('Native connection key store is linked.')
    if not path.exists():return {}
    if path.stat().st_uid!=os.geteuid() or stat.S_IMODE(path.stat().st_mode)&0o077:
        raise ValueError('Native connection key store is not private.')
    value=json.loads(path.read_text())
    if not isinstance(value,dict):raise ValueError('Invalid native connection key store.')
    return value


def environment(profile,data):
    with LOCK:
        keys=_keys(data)
        if profile not in keys:
            keys[profile]=secrets.token_urlsafe(32)
            path=key_path(data);path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
            with tempfile.NamedTemporaryFile(mode='w',dir=path.parent,delete=False) as handle:
                json.dump(keys,handle);temporary=handle.name
            os.chmod(temporary,0o600);os.replace(temporary,path)
        return {'SCYLAX_NATIVE_BROKER':str(Path(data).parent/'native-connections.sock'),
                'SCYLAX_NATIVE_KEY':keys[profile]}


def dispatch(profile,name,body):
    import connections as c
    import connection_actions as actions
    if name=='scylax_connection_action_status':
        with actions.db() as conn:
            record=conn.execute('SELECT * FROM actions WHERE id=? AND profile=?',(body.get('id'),profile)).fetchone()
            if not record:raise ValueError('Request not found for this agent.')
            actions.connection(record['provider'],profile)
            return {'id':record['id'],'status':record['status'],'result':record['result']}
    if name=='scylax_connection_status':
        if body:raise ValueError('This tool takes no arguments.')
        settings=c.load()
        permitted={key for key,row in settings.items() if profile in row.get('agents',[]) and not row.get('paused') and not row.get('removed')}
        rows=[]
        for row in c.snapshot()['connections']:
            provider=row['id']
            if provider not in permitted:continue
            accounts=c.linked_accounts(provider) if provider in c.MULTI_ACCOUNT else []
            visible=[a for a in accounts if a['access']!='home_only']
            if accounts and not visible:continue
            item={k:v for k,v in row.items() if k in ('id','name','status','access')}
            if row.get('extra_accounts'):item['accounts']=[{'label':a['label'],'access':a['access']} for a in visible]
            rows.append(item)
        return {'connections':rows}
    if body.get('provider') not in NATIVE:raise ValueError('Choose an assigned native connection.')
    if name=='scylax_connection_read':return c.read(body,profile=profile)
    methods={'scylax_connection_search':actions.search,'scylax_connection_schema':actions.schema,
             'scylax_connection_execute_read':actions.execute_read,'scylax_connection_request_action':actions.stage}
    if name not in methods:raise ValueError('Unsupported native connection operation.')
    return methods[name](body,profile)


def start(data,handler=None):
    path=Path(data).parent/'native-connections.sock'
    if path.is_symlink():raise ValueError('Native connection socket is linked.')
    if path.exists():
        if not stat.S_ISSOCK(path.stat().st_mode):raise ValueError('Native connection socket path is occupied.')
        probe=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
        try:
            probe.connect(str(path))
        except ConnectionRefusedError:path.unlink()
        else:raise ValueError('Native connection service is already running.')
        finally:probe.close()
    run=handler or dispatch
    class Handler(socketserver.StreamRequestHandler):
        def handle(self):
            self.connection.settimeout(110)
            try:
                raw=self.rfile.readline(LIMIT+1)
                if len(raw)>LIMIT:raise ValueError('Native connection request is too large.')
                message=json.loads(raw)
                profile=message.get('profile');key=message.get('key');body=message.get('body')
                if not isinstance(profile,str) or not isinstance(key,str) or not isinstance(body,dict):
                    raise ValueError('Invalid native connection request.')
                expected=_keys(data).get(profile)
                if not expected or not hmac.compare_digest(key,expected):raise ValueError('Native connection authentication failed.')
                result={'ok':True,'result':run(profile,message.get('name'),body)}
                encoded=json.dumps(result).encode()
                if len(encoded)+1>LIMIT:raise ValueError('Native connection result is too large.')
            except Exception as error:
                message=str(error) if isinstance(error,ValueError) else 'Native connection request failed.'
                encoded=json.dumps({'ok':False,'error':message[:500]}).encode()
            self.wfile.write(encoded+b'\n')
    class Server(socketserver.ThreadingUnixStreamServer):
        daemon_threads=True
    server=Server(str(path),Handler)
    path.chmod(0o600)
    threading.Thread(target=server.serve_forever,name='native-connections',daemon=True).start()
    return server


def request(profile,name,body,env=None):
    env=os.environ if env is None else env
    payload={'profile':profile,'key':env.get('SCYLAX_NATIVE_KEY',''),'name':name,'body':body}
    raw=json.dumps(payload).encode()+b'\n'
    if len(raw)>LIMIT:raise ValueError('Native connection request is too large.')
    try:
        with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
            client.settimeout(110);client.connect(env['SCYLAX_NATIVE_BROKER']);client.sendall(raw)
            with client.makefile('rb') as stream:response=stream.readline(LIMIT+1)
        if len(response)>LIMIT:raise ValueError('Native connection result is too large.')
        result=json.loads(response)
        if not result.get('ok'):raise ValueError(result.get('error') or 'Native connection request failed.')
        return result['result']
    except (OSError,KeyError,json.JSONDecodeError):
        raise ValueError('The staging native connection service is unavailable.') from None
