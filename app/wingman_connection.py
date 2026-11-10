"""Local Wingman broker connection, scoped to separate Scylax agent sessions."""
import copy
import json
import shutil
import subprocess
import sys
from pathlib import Path
import yaml
import resource_context as context
from resource_files import write_with_backup

SETTINGS=context.DATA_DIR/'wingman.json'
READ={'browser_tabs_context','browser_tabs_list','browser_read_page','browser_get_page_text','browser_find','browser_screenshot'}
CONTROL={'browser_tabs_create','browser_navigate','browser_click','browser_form_input','browser_act'}

def command():
    binary=shutil.which('wingman')
    if binary:return [binary]
    node=shutil.which('node')
    for root in (Path.home()/'wingmanv2.0',Path.home()/'wingman'):
        path=root/'bin/wingman.js'
        if node and path.is_file():return [node,str(path)]
    return None

def run(args,timeout=15):
    cmd=command()
    if not cmd:raise ValueError('Wingman is not installed on this Mac.')
    try:r=subprocess.run([*cmd,*args],stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=timeout)
    except subprocess.TimeoutExpired:raise ValueError('Wingman did not respond in time.') from None
    if r.returncode:raise ValueError('Wingman could not complete the request. Check the browser extension and bridge port.')
    try:return json.loads(r.stdout)
    except ValueError:raise ValueError('Wingman returned an unreadable response.') from None

def load():
    if not SETTINGS.exists():return {}
    data=json.loads(SETTINGS.read_text())
    if not isinstance(data,dict):raise ValueError('Wingman settings are invalid.')
    return data

def release_agent(profile):
    cfg=load()
    if profile not in cfg.get('agents',[]):return False
    cfg['agents']=[a for a in cfg['agents'] if a!=profile]
    write_with_backup(SETTINGS,json.dumps(cfg,indent=2));SETTINGS.chmod(0o600)
    return True

def regrant_agent(profile):
    cfg=load()
    if not cfg or profile in cfg.get('agents',[]):return
    cfg['agents']=[*cfg.get('agents',[]),profile]
    write_with_backup(SETTINGS,json.dumps(cfg,indent=2));SETTINGS.chmod(0o600)

def port_number(value):
    if isinstance(value,bool):raise ValueError('Choose a valid local bridge port.')
    try:port=int(value)
    except (TypeError,ValueError):raise ValueError('Choose a valid local bridge port.')
    if not 1024<=port<=65535:raise ValueError('Choose a bridge port between 1024 and 65535.')
    return port

def status():
    cfg=load();result={'installed':bool(command()),'configured':bool(cfg.get('port')),'agents':cfg.get('agents',[]),'access':cfg.get('access','read_only'),'paused':bool(cfg.get('paused')),'port':cfg.get('port',7869),'online':False,'locked':False,'extension_connected':False,'running':False,'status':'not_configured'}
    result['mode']=cfg.get('mode','local')
    if result['mode']=='remote':
        import wingman_relay
        result.update(wingman_relay.status())
        if result['paused']:result['status']='paused'
        return result
    if not result['installed']:result['status']='not_installed';return result
    try:
        state=run(['status','--port',str(result['port'])])
        result.update(running=bool(state.get('running')),locked=bool(state.get('locked')),extension_connected=bool(state.get('extensionConnected')))
        result['online']=result['running'] and result['extension_connected'] and not result['locked']
        if result['configured']:result['status']='paused' if result['paused'] else 'locked' if result['locked'] else 'connected' if result['online'] else 'extension_offline' if result['running'] else 'bridge_offline'
    except ValueError as e:result['error']=str(e);result['status']='bridge_offline' if result['configured'] else 'not_configured'
    return result

def configure(body):
    cfg=load();action=body.get('action','save');before=copy.deepcopy(cfg)
    if action=='save':
        agents=body.get('agents',[]);known={a['profile'] for a in context.roster()['agents']}
        if not isinstance(agents,list) or any(not isinstance(a,str) or a not in known for a in agents):raise ValueError('Choose known agents.')
        if body.get('access') not in ('read_only','full'):raise ValueError('Choose read-only or browser-control access.')
        mode=body.get('mode',cfg.get('mode','local'))
        if mode not in ('local','remote'):raise ValueError('Choose a local bridge or paired browser.')
        if mode=='local' and not command():raise ValueError('Install Wingman before assigning browser access.')
        cfg.update(mode=mode,port=port_number(body.get('port',cfg.get('port',7869))),agents=list(dict.fromkeys(agents)),access=body['access'],paused=False)
    elif action in ('pause','resume'):cfg['paused']=action=='pause'
    elif action=='remove':cfg={}
    else:raise ValueError('Unknown Wingman action.')
    profiles=set(before.get('agents',[]))|set(cfg.get('agents',[]))
    originals={p:(context._home(p)/'config.yaml').read_text() for p in profiles}
    previous=SETTINGS.read_text() if SETTINGS.exists() else None
    try:
        write_with_backup(SETTINGS,json.dumps(cfg,indent=2));SETTINGS.chmod(0o600)
        for profile in profiles:
            path=context._home(profile)/'config.yaml'
            if path.is_symlink():raise ValueError('Linked agent configuration is not supported.')
            data=yaml.safe_load(originals[profile]) or {};servers=data.setdefault('mcp_servers',{})
            if profile in cfg.get('agents',[]) and not cfg.get('paused'):
                servers['scylax-wingman']={'command':sys.executable,'args':[str(context.ROOT/'wingman_runtime.py'),profile]}
            else:servers.pop('scylax-wingman',None)
            write_with_backup(path,yaml.safe_dump(data,sort_keys=False,allow_unicode=True))
    except Exception:
        for profile,text in originals.items():write_with_backup(context._home(profile)/'config.yaml',text)
        if previous is None:SETTINGS.unlink(missing_ok=True)
        else:write_with_backup(SETTINGS,previous)
        raise
    if action=='remove':
        import wingman_relay
        wingman_relay.disconnect()
    elif action=='save' and cfg.get('mode')=='remote':
        import wingman_relay
        wingman_relay.set_access('browser_control' if cfg.get('access')=='full' else 'read_only')
    context.audit('operator','wingman.'+action,{'agents':cfg.get('agents',[])})
    return status()

def granted(profile):
    cfg=load()
    if profile not in cfg.get('agents',[]) or cfg.get('paused'):raise ValueError('Wingman is not assigned or is paused for this agent.')
    return cfg

def pairing_status():
    """The pairing-first status contract used by Alfred's Wingman setup."""
    import wingman_relay
    state=wingman_relay.status();cfg=load()
    known={agent['profile'] for agent in context.roster()['agents']}
    ready=bool(state['paired'] and cfg.get('mode')=='remote' and not cfg.get('paused')
               and known.issubset(set(cfg.get('agents',[]))))
    state.update(mode='remote',configured=state['paired'],agent_tools_ready=ready,
                 access_level=state.get('device_access','read_only'),
                 connection_state={'not_paired':'not_connected','bridge_offline':'relay_offline',
                                   'locked':'idle_locked','extension_offline':'browser_disconnected',
                                   'connected':'online'}.get(state['status'],'not_connected'),
                 device=state.get('device_name',''),agents=cfg.get('agents',[]) if state['paired'] else [])
    return state

def activate_pairing(access_level):
    """Successful pairing registers the crew, as Alfred's provider bridge does."""
    if access_level not in ('read_only','browser_control'):raise ValueError('Choose read-only access or browser control.')
    return configure({'action':'save','mode':'remote',
                      'access':'full' if access_level=='browser_control' else 'read_only',
                      'agents':[agent['profile'] for agent in context.roster()['agents']]})

def change_pairing_access(access_level):
    import wingman_relay
    if not wingman_relay.status()['paired']:raise ValueError('Pair Wingman before changing its saved access.')
    activate_pairing(access_level)
    return pairing_status()

def disconnect_pairing():
    configure({'action':'remove'})
    return pairing_status()

def definitions(profile):
    cfg=granted(profile);allowed=READ|(CONTROL if cfg.get('access')=='full' else set())
    if cfg.get('mode')=='remote':
        import wingman_relay
        device=wingman_relay.status()
        if device.get('device_access')!='browser_control':allowed=READ
        return [{'name':name,'description':name.replace('browser_','').replace('_',' ').capitalize(),
                 'inputSchema':copy.deepcopy(wingman_relay.SCHEMAS[name]),
                 'annotations':{'readOnlyHint':name in READ}} for name in sorted(allowed)]
    result=[]
    for tool in run(['tools']).get('tools',[]):
        if tool.get('name') not in allowed:continue
        tool=copy.deepcopy(tool);schema=tool.get('inputSchema',{})
        schema.get('properties',{}).pop('sessionId',None)
        if isinstance(schema.get('required'),list):schema['required']=[x for x in schema['required'] if x!='sessionId']
        result.append(tool)
    return result

def call(profile,name,args):
    cfg=granted(profile)
    allowed=READ|(CONTROL if cfg.get('access')=='full' else set())
    if name not in allowed or not isinstance(args,dict):raise ValueError('This browser operation is not allowed.')
    if 'sessionId' in args:raise ValueError('Scylax assigns an isolated browser session automatically.')
    if cfg.get('mode')=='remote':
        import wingman_relay
        return wingman_relay.call(profile,name,args)
    current=status()
    if not current['online']:raise ValueError('Unlock Wingman and connect its browser extension before using browser tools.')
    session='scylax-'+profile
    return run(['run',name,json.dumps({**args,'sessionId':session}),'--port',str(cfg['port']),'--session-id',session],timeout=90)
