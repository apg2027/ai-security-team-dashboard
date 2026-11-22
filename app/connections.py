"""Scylax connection management and bounded read tools using the local Composio CLI."""
import copy
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
from pathlib import Path
import yaml
import resource_context as context
from resource_files import write_with_backup

CONFIG = context.DATA_DIR/'connections.json'
LOCK = threading.RLock()
CACHE = {'at':0,'accounts':{},'error':None,'signed_in':False}
READ_ACCOUNTS_SECONDS = 60
LOGIN = {'pending':False,'url':None,'started':0,'process':None}
PROVIDERS = {
 'github':('GitHub','Repositories, issues and pull requests.'),
 'googlecalendar':('Google Calendar','Calendars and upcoming events.'),
 'notion':('Notion','Workspace pages and knowledge search.'),
 'obsidian':('Obsidian','Notes from a local vault.'),
 'gmail':('Gmail','Your inbox and message summaries.'),
 'azure_devops':('Azure DevOps','Work items, repos, pull requests, pipelines and wiki.'),
 'microsoft_security':('Microsoft Security','Defender incidents, alerts and hunting, sign-in logs, Sentinel, and account and device response.'),
 'aws_security':('AWS Security','Security Hub and GuardDuty findings, IAM users and access keys, EC2 instances, and user, key and instance response.'),
 'aws_monitor':('AWS Monitor','CloudTrail events, CloudWatch alarms and metrics, and CloudWatch Logs queries.'),
 'gcp_security':('Google Cloud Security','Security Command Center findings, IAM policy and service accounts, Compute instances and firewalls, and account, key and instance response.'),
 'gcp_monitor':('Google Cloud Monitor','Cloud Audit Logs, Cloud Logging queries, and Monitoring alert policies, metrics and uptime checks.'),
}
KEYCHAIN_SERVICE='scylax-azure-devops'  # the Azure DevOps token's name in the secret store (secret_store.py)
LOCAL_PROVIDERS=('obsidian','azure_devops','microsoft_security','aws_security','aws_monitor','gcp_security','gcp_monitor')  # not Composio toolkits: no Composio account to connect or choose
# Built-in API connections: the app calls the service itself. Each module offers the same functions (ready,
# setup_help, settings_from, view, read, search, schema, tool_name, is_read, check_arguments, call, always_review)
# and the exceptions ToolFailed (the service said no) and Unanswered (no answer, so a change may have happened).
NATIVE={'microsoft_security':'ms_security','aws_security':'aws_security','aws_monitor':'aws_monitor',
        'gcp_security':'gcp_security','gcp_monitor':'gcp_monitor'}

def native(provider):
    """The module behind a built-in API connection, or None for any other provider."""
    name=NATIVE.get(provider) if isinstance(provider,str) else None
    return __import__('importlib').import_module(name) if name else None
class ConnectionError(ValueError): pass

def cli():
    return shutil.which('composio') or next((str(path) for path in
        (Path.home()/'.composio/composio', Path.home()/'.local/bin/composio') if path.is_file()),
        str(Path.home()/'.local/bin/composio'))

# Apps listed because they have an active Composio account, whoever connected them (this page, the Composio CLI or
# website, another agent). Slack is listed here too, so agents can read it as a tool; it still cannot be added from
# the app catalogue, where it would be mistaken for the Slack chat channel set up under Channels.
CONNECTED_SKIP=()
CONNECTED_DESCRIPTION='Connected through Composio.'
TOOLKIT_NAMES={'googlemeet':'Google Meet','googletasks':'Google Tasks','googlesheets':'Google Sheets',
 'googledocs':'Google Docs','googledrive':'Google Drive','serpapi':'SerpApi','microsoft_entra_id':'Microsoft Entra ID'}

def toolkit_name(slug):
    return TOOLKIT_NAMES.get(slug) or ' '.join(w.upper() if len(w)<=2 else w.capitalize() for w in slug.split('_'))

def connected_toolkits(catalog):
    """{slug:(name,description)} for each Composio toolkit with at least one ACTIVE account."""
    import connection_catalogue
    return {slug:(toolkit_name(slug),CONNECTED_DESCRIPTION) for slug,rows in (catalog or {}).items()
            if isinstance(slug,str) and connection_catalogue.SLUG.fullmatch(slug) and slug not in CONNECTED_SKIP
            and isinstance(rows,list) and any(isinstance(a,dict) and a.get('status')=='ACTIVE' for a in rows)}

def providers(catalog=None):
    """Every app the page shows: built-in ones, ones added from the catalogue, and ones with an active Composio
    account. Without a catalog this uses the last account list already fetched, so it never calls Composio itself."""
    import connection_catalogue
    if catalog is None:catalog=CACHE['accounts'] or _recent_accounts()
    # An app agents were given stays listed after its account expires, so it can still be seen and removed.
    try:saved=load()
    except ConnectionError:saved={}
    assigned={key:(toolkit_name(key),CONNECTED_DESCRIPTION) for key,row in saved.items()
              if isinstance(key,str) and connection_catalogue.SLUG.fullmatch(key) and key not in CONNECTED_SKIP
              and isinstance(row,dict) and row.get('agents') and not row.get('removed')}
    merged={**assigned,**connected_toolkits(catalog),**connection_catalogue.additions(),**PROVIDERS}
    extra=sorted((key for key in merged if key not in PROVIDERS),key=lambda key:merged[key][0].lower())
    return {key:merged[key] for key in [*PROVIDERS,*extra]}  # built-in apps first, the rest by name

def tool_refusal(stdout):
    """The tool's own error from a failed `composio execute`, or '' when the output is not one."""
    try:
        start=(stdout or '').index('{')
        result=json.JSONDecoder().raw_decode(stdout[start:])[0]
    except ValueError:return ''
    if not isinstance(result,dict) or result.get('successful') is not False:return ''
    error=result.get('error')
    if not isinstance(error,str) or not error.strip():return ''
    return re.sub(r'\s+',' ',error).strip()[:500]

def run(args,timeout=45,allow_link=False,structured=True):
    try:
        r=subprocess.run([cli(),*args],stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=timeout)
    except subprocess.TimeoutExpired: raise ConnectionError('Connection request timed out. Refresh status before retrying.') from None
    except OSError: raise ConnectionError('The local Composio CLI is unavailable.') from None
    if r.returncode:
        out = ((r.stdout or '') + ' ' + (r.stderr or '')).lower()
        if 'not logged in' in out:
            raise ConnectionError('Sign in to Composio to manage accounts.')
        # A tool that ran and said why it refused (a missing field, a bad value) is not an account problem:
        # pass its own message on, so an agent fixes its arguments instead of asking for a reconnect.
        refusal=tool_refusal(r.stdout)
        if refusal:raise ConnectionError('The service refused the request: '+refusal)
        raise ConnectionError('Composio could not complete the request. Check the selected account or reconnect it.')
    if not structured:return {'completed':True}
    # Notices may precede the structured result; do not return credentials or raw CLI logs.
    try:return json.loads(r.stdout)
    except ValueError:
        for match in re.finditer(r'(?m)^\s*[{\[]',r.stdout):
            try:return json.JSONDecoder().raw_decode(r.stdout[match.end()-1:])[0]
            except ValueError:pass
    if allow_link:
        for url in re.findall(r'https://[^\s\"<>]+',r.stdout):
            host=urllib.parse.urlparse(url).hostname or ''
            if host=='composio.dev' or host.endswith('.composio.dev'):return {'url':url.rstrip('.,)')}
    raise ConnectionError('Composio returned an unreadable response.')

def cloud_vault():
    """The vault mounted from Azure Files when Jarvis runs in the cloud ('' on a Mac).

    OBSIDIAN_VAULT_PATH replaces the folder chosen in Settings, so the Knowledge page,
    note reads and approved note writes all use the mounted share."""
    raw=(os.environ.get('OBSIDIAN_VAULT_PATH') or '').strip()
    if not raw:return ''
    path=Path(raw).expanduser()
    return str(path.resolve()) if path.is_absolute() else ''

def vault_name(root):
    """Vault name for obsidian:// links: the Mac copy's name (OBSIDIAN_VAULT_NAME) in the cloud."""
    return (os.environ.get('OBSIDIAN_VAULT_NAME') or '').strip() or Path(root).name

def load():
    d={}
    if CONFIG.exists():
        try:
            d=json.loads(CONFIG.read_text())
            if not isinstance(d,dict):raise ValueError()
        except (OSError,ValueError):raise ConnectionError('Connection settings could not be read.') from None
    cloud=cloud_vault()
    if cloud:
        row=d.get('obsidian')
        d['obsidian']={**(row if isinstance(row,dict) else {}),'vault':cloud}
    return d

def accounts(fresh=False):
    with LOCK:
        if fresh or time.monotonic()-CACHE['at']>20:
            signed_in=False
            try:
                identity=run(['whoami'])
                if not isinstance(identity,dict):raise ConnectionError('Sign in to Composio to manage accounts.')
                signed_in=True
                d=run(['connections','list'])
                if not isinstance(d,dict):raise ConnectionError('Unexpected connection catalog.')
                CACHE.update(at=time.monotonic(),accounts=d,error=None,signed_in=True)
                _save_recent_accounts(d)
            except ConnectionError as e:CACHE.update(at=time.monotonic(),accounts={},error=str(e),signed_in=signed_in)
        return CACHE['accounts']

def _recent_accounts_file():
    return CONFIG.with_name('connection-accounts-recent.json')

def _save_recent_accounts(catalog):
    """Share the account list across processes: each agent turn can start its own tool process."""
    target=_recent_accounts_file();staging=target.with_name(f'.{target.name}.{os.getpid()}.{threading.get_ident()}')
    try:
        descriptor=os.open(staging,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
        with os.fdopen(descriptor,'w',encoding='utf-8') as stream:json.dump({'at':time.time(),'accounts':catalog},stream)
        os.replace(staging,target)
    except OSError:
        try:staging.unlink()
        except OSError:pass

def _recent_accounts():
    """The account list another process saved last, whatever its age ({} when there is none)."""
    try:
        saved=json.loads(_recent_accounts_file().read_text(encoding='utf-8'))
        return saved['accounts'] if isinstance(saved.get('accounts'),dict) else {}
    except (OSError,ValueError,KeyError,TypeError,AttributeError):return {}

def forget_recent_accounts():
    CACHE['at']=0
    try:_recent_accounts_file().unlink()
    except OSError:pass

def accounts_for_read():
    """An account list up to READ_ACCOUNTS_SECONDS old, for reads only.

    Pausing, removing and agent assignment are still checked from settings on every call, and the provider
    rejects a revoked account itself. Anything that changes data keeps asking accounts(True)."""
    try:
        saved=json.loads(_recent_accounts_file().read_text(encoding='utf-8'))
        age=time.time()-float(saved['at'])
        if 0<=age<=READ_ACCOUNTS_SECONDS and isinstance(saved['accounts'],dict) and saved['accounts']:return saved['accounts']
    except (OSError,ValueError,KeyError,TypeError):pass
    return accounts(True)

def safe_accounts(provider,all_accounts):
    return [{'id':str(a.get('id','')),'label':str(a.get('alias') or a.get('display_name') or a.get('name') or a.get('word_id') or 'Connected account'), 'status':str(a.get('status','UNKNOWN'))} for a in all_accounts.get(provider,[]) if isinstance(a,dict) and a.get('id')]

def selected(provider,settings,catalog):
    rows=safe_accounts(provider,catalog); saved=settings.get(provider,{})
    account=saved.get('account')
    # A saved account Composio no longer has (reconnected or replaced) counts as unset,
    # so the single remaining active account is picked instead of an empty selection.
    if not account or not any(a['id']==account for a in rows):
        active=[a for a in rows if a['status']=='ACTIVE']
        if len(active)==1:account=active[0]['id']
    return next((a for a in rows if a['id']==account),None)

MULTI_ACCOUNT=('gmail','googlecalendar')
MAX_EXTRA_ACCOUNTS=3
# home_only: shown on Home, but agents cannot read or act on it.
MULTI_ACCOUNT_ACCESS=('home_only','read_only','approval','full')
ACCOUNT_LABEL=re.compile(r'^[A-Za-z0-9][A-Za-z0-9 _-]{0,29}$')

def linked_accounts(provider,settings=None):
    """Every account a service uses, main account first. Each has its own label and access level."""
    row=(load() if settings is None else settings).get(provider) or {}
    linked=[]
    if row.get('account'):linked.append({'account':row['account'],'label':row.get('label') or 'Main','access':row.get('access','read_only'),'primary':True})
    if provider in MULTI_ACCOUNT:
        for extra in row.get('extra_accounts') or []:
            if isinstance(extra,dict) and isinstance(extra.get('account'),str):
                linked.append({'account':extra['account'],'label':str(extra.get('label') or 'Other'),'access':extra.get('access','read_only'),'primary':False})
    return linked

def account_view(provider,row,label=None):
    """The connection as one account: its id and access replace the main account's when a label names another."""
    if not row.get('extra_accounts'):
        if label and provider in MULTI_ACCOUNT and str(label).casefold()!=(row.get('label') or 'Main').casefold():
            raise ConnectionError(f'No account is labelled "{str(label)[:30]}".')
        return row
    linked=linked_accounts(provider,{provider:row})
    chosen=linked[0] if not label else next((a for a in linked if a['label'].casefold()==str(label).casefold()),None)
    if not chosen:raise ConnectionError('Choose one of these accounts: '+', '.join(a['label'] for a in linked)+'.')
    view={key:value for key,value in row.items() if key!='extra_accounts'}
    view.update(account=chosen['account'],access=chosen['access'],label=chosen['label'])
    return view

def save_extra_account(body):
    provider=body.get('provider');account=body.get('account')
    if provider not in MULTI_ACCOUNT:raise ConnectionError('Extra accounts are available for Gmail and Calendar.')
    if not isinstance(account,str) or not account:raise ConnectionError('Choose an account.')
    with LOCK:
        data=load();row=dict(data.get(provider) or {})
        if not row.get('account'):raise ConnectionError('Save the main account first.')
        extras=[dict(e) for e in row.get('extra_accounts') or [] if isinstance(e,dict)]
        if body.get('remove'):
            extras=[e for e in extras if e.get('account')!=account]
        else:
            if account==row['account']:raise ConnectionError('That is already the main account.')
            if not any(a['id']==account and a['status']=='ACTIVE' for a in safe_accounts(provider,accounts(True))):raise ConnectionError('Choose an active account.')
            existing=next((e for e in extras if e.get('account')==account),{})
            label=body.get('label') or existing.get('label');main=body.get('main_label') or row.get('label') or 'Main'
            if not isinstance(label,str) or not isinstance(main,str) or not ACCOUNT_LABEL.fullmatch(label.strip()) or not ACCOUNT_LABEL.fullmatch(main.strip()):raise ConnectionError('Labels use up to 30 letters, numbers, spaces, hyphens or underscores.')
            label,main=label.strip(),main.strip()
            access=body.get('access',existing.get('access','read_only'))
            if access not in MULTI_ACCOUNT_ACCESS:raise ConnectionError('Choose a valid access level.')
            others=[e for e in extras if e.get('account')!=account]
            if label.casefold() in {main.casefold()}|{str(e.get('label')).casefold() for e in others}:raise ConnectionError('Give each account a different label.')
            if len(others)>=MAX_EXTRA_ACCOUNTS:raise ConnectionError(f'Up to {MAX_EXTRA_ACCOUNTS} extra accounts.')
            extras=others+[{'account':account,'label':label,'access':access}]
            row['label']=main
        if extras:row['extra_accounts']=extras
        else:row.pop('extra_accounts',None)
        data[provider]=row;save_settings(data)
        context.audit('operator','connection.extra_account',{'provider':provider,'removed':bool(body.get('remove'))})
    import server
    server.start_comms_refresh(force=True)
    return snapshot()

def release_agent(profile):
    """Take an archived agent off every connection, so saving a connection cannot trip over its missing profile.
    Returns what it held, for regrant_agent."""
    with LOCK:
        data=load();held=[]
        for key,row in data.items():
            if isinstance(row,dict) and profile in row.get('agents',[]):
                row['agents']=[a for a in row['agents'] if a!=profile];held.append(key)
        if held:save_settings(data)
    import wingman_connection
    return {'connections':held,'wingman':wingman_connection.release_agent(profile)}

def regrant_agent(profile,grants):
    """Give a restored agent back what it held, unless the connection was removed while it was away."""
    grants=grants if isinstance(grants,dict) else {}
    with LOCK:
        data=load();changed=False
        for key in grants.get('connections') or []:
            row=data.get(key)
            if isinstance(row,dict) and not row.get('removed') and profile not in row.get('agents',[]):
                row['agents']=[*row.get('agents',[]),profile];changed=True
        if changed:
            save_settings(data);sync_profiles(data,[profile])
    if grants.get('wingman'):
        import wingman_connection
        wingman_connection.regrant_agent(profile)

def local_vaults():
    registry=Path.home()/'Library/Application Support/obsidian/obsidian.json'
    try:
        data=json.loads(registry.read_text())
        result=[]
        for vault in data.get('vaults',{}).values():
            path=Path(vault.get('path',''))
            if path.is_absolute() and path.is_dir() and (path/'.obsidian').is_dir():
                result.append({'name':path.name,'path':str(path)})
        return result
    except (OSError,ValueError,AttributeError,TypeError):return []

def _ado_auth():
    import azure_devops
    try:return azure_devops.auth_mode()
    except ConnectionError:return 'pat'

def snapshot(fresh=False):
    catalog=accounts(fresh);settings=load();result=[]
    for key,(name,description) in providers(catalog).items():
        saved=settings.get(key,{})
        account=selected(key,settings,catalog)
        ready=bool(account and account['status']=='ACTIVE')
        if key=='obsidian':
            vault=Path(saved.get('vault') or '/nonexistent')
            ready=bool(saved.get('vault') and vault.is_dir())
        elif key=='azure_devops':
            import azure_devops
            org=saved.get('organization') or ''
            ready=bool(azure_devops.ORGANIZATION.fullmatch(org) and azure_devops.has_token(org))
        elif native(key):
            ready=native(key).ready(saved)
        result.append({'id':key,'name':name,'description':description,'connected':ready,
          'source':'local' if key in LOCAL_PROVIDERS else 'composio',
          **({'organization':saved.get('organization') or '','keychain_service':KEYCHAIN_SERVICE,'secret_help':__import__('azure_devops').token_help(saved.get('organization') or 'organization'),'auth':_ado_auth()} if key=='azure_devops' else {}),
          **(native(key).view(saved) if native(key) else {}),
          'paused':bool(saved.get('paused')),'removed':bool(saved.get('removed')),
          'status':'removed' if saved.get('removed') else 'paused' if saved.get('paused') else 'connected' if ready else 'choose_account' if len(safe_accounts(key,catalog))>1 else 'not_connected',
          'accounts':safe_accounts(key,catalog),'account':account['id'] if account else '',
          'agents':saved.get('agents',[]),'vault':saved.get('vault','') if key=='obsidian' else '',
          'vault_name':vault_name(saved['vault']) if key=='obsidian' and saved.get('vault') else '',
          'access':saved.get('access','read_only'),'label':saved.get('label') or 'Main',
          **({'mailbox':saved.get('mailbox','')} if key=='outlook' else {}),
          'extra_accounts':[{**a,'status':next((r['status'] for r in safe_accounts(key,catalog) if r['id']==a['account']),'MISSING')} for a in linked_accounts(key,settings) if not a['primary']]})
    import wingman_connection
    import connection_catalogue
    return {'connections':result,'wingman':wingman_connection.pairing_status(),'vaults':[] if cloud_vault() else local_vaults(),'cloud_vault':cloud_vault(),'agents':[{'id':a['profile'],'name':a['name']} for a in context.roster()['agents']],
      'cli':Path(cli()).is_file(),'signed_in':CACHE['signed_in'],'signing_in':LOGIN['pending'],
      'signin_url':LOGIN.get('url') if LOGIN['pending'] else None,
      'installing':connection_catalogue.INSTALL['running'],'install_error':None if Path(cli()).is_file() else connection_catalogue.INSTALL['error'],'error':CACHE['error']}

def save_settings(data):
    write_with_backup(CONFIG,json.dumps(data,indent=2))
    CONFIG.chmod(0o600)
    try:
        # Only the container image, which restores this copy at startup. Anywhere else it is an unused file.
        if os.environ.get('JMC_PERSIST_CONNECTIONS') == '1' and os.environ.get('HERMES_HOME'):
            persistent_conn = Path(os.environ['HERMES_HOME'])/'jmc-data'/'connections.json'
            persistent_conn.parent.mkdir(parents=True, exist_ok=True)
            persistent_conn.write_text(json.dumps(data, indent=2), encoding='utf-8')
    except OSError:
        pass

def calendar_selection(provider=None):
    from comms_sources import calendar_provider
    settings=load();provider=provider or calendar_provider(settings)
    if provider not in ('googlecalendar','zoho_calendar','outlook'):raise ConnectionError('Choose a supported calendar provider.')
    row=settings.get(provider,{})
    return {'provider':provider,'account':row.get('account',''), 'revision':int(row.get('calendar_revision') or 0),
            'account_key':'|'.join(a['account'] for a in linked_accounts(provider,settings)),
            'calendars':row.get('calendars') or [{'id':'primary','name':'Primary'}]}

def discover_calendars(provider=None):
    selection=calendar_selection(provider);provider=selection['provider']
    settings=load();account=selected(provider,settings,accounts(True))
    if not account or account['status']!='ACTIVE':raise ConnectionError('Choose an active calendar account first.')
    if provider=='outlook':
        from microsoft_comms import mailbox
        target=mailbox(settings.get('outlook',{}).get('mailbox'))
        return {'calendars':[{'id':'primary','name':target+' calendar','primary':True,'timezone':'Europe/London'}],
                'partial':False,'selection':selection}
    slug='ZOHO_CALENDAR_LIST_CALENDARS' if provider=='zoho_calendar' else 'GOOGLECALENDAR_LIST_CALENDARS'
    args={'category':'own','show_hidden_calendars':False} if provider=='zoho_calendar' else {'max_results':250,'show_hidden':False,'show_deleted':False}
    response=run(['execute','--account',account['id'],slug,'-d',json.dumps(args)],timeout=90)
    if not isinstance(response,dict) or not response.get('successful'):
        raise ConnectionError('Calendar discovery is unavailable. Check the selected account.')
    result=response.get('data') or {}
    if not isinstance(result,dict):raise ConnectionError('Calendar discovery returned an invalid response.')
    rows=[]
    for item in result.get('calendars') or []:
        if not isinstance(item,dict) or item.get('deleted'):continue
        cid=item.get('uid') if provider=='zoho_calendar' else item.get('id')
        name=item.get('name') or item.get('summaryOverride') or item.get('summary') or cid
        if isinstance(cid,str) and 0<len(cid)<=256 and isinstance(name,str):
            rows.append({'id':cid,'name':name[:120], 'primary':bool(item.get('primary') or item.get('isdefault')),
                         'timezone':str(item.get('timezone') or item.get('timeZone') or '')[:80]})
    return {'calendars':rows,'partial':bool(result.get('next_page_token')),
            'selection':selection}

def save_calendars(body):
    requested=body.get('ids')
    if not isinstance(requested,list) or not 1<=len(requested)<=5 or any(not isinstance(x,str) for x in requested):
        raise ConnectionError('Choose between one and five calendars.')
    available=discover_calendars(body.get('provider'))
    if available['partial']:raise ConnectionError('Calendar discovery is incomplete. Try again later.')
    by_id={row['id']:row for row in available['calendars']}
    if any(cid not in by_id for cid in requested):raise ConnectionError('One selected calendar is no longer accessible.')
    with LOCK:
        data=load();provider=available['selection']['provider'];row=dict(data.get(provider) or {})
        account=available['selection']['account']
        if row.get('account')!=account:raise ConnectionError('Calendar account changed. Refresh the connection first.')
        chosen=[{'id':cid,'name':by_id[cid]['name'],'timezone':by_id[cid]['timezone']}
                for cid in dict.fromkeys(requested)]
        if row.get('calendars')!=chosen:
            row['calendars']=chosen;row['calendar_revision']=int(row.get('calendar_revision') or 0)+1
            data[provider]=row;save_settings(data)
    import server
    server.start_comms_refresh(force=True)
    return calendar_selection(provider)

GITHUB_REPO=re.compile(r'^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}$')
MAX_HOME_REPOS=8

def github_repos():
    """Repos picked for Home, plus the ones the last poll saw, for the Connections picker.
    No Composio call: suggestions come from the poller's cache."""
    row=load().get('github') or {}
    picked=[r for r in (row.get('home_repos') or []) if isinstance(r,str) and GITHUB_REPO.match(r)]
    try:
        import server
        cache=server.read_github()
    except Exception:
        cache={}
    seen=[r.get('repo') for r in cache.get('repos') or [] if isinstance(r,dict) and isinstance(r.get('repo'),str)]
    seen+=[r for r in cache.get('recent') or [] if isinstance(r,str) and GITHUB_REPO.match(r) and r not in seen]
    return {'picked':picked,'suggestions':[r for r in seen if r not in picked],
            'missing':cache.get('missing') or [],'login':cache.get('login') or '','max':MAX_HOME_REPOS}

def save_github_repos(body):
    requested=body.get('repos')
    if not isinstance(requested,list) or len(requested)>MAX_HOME_REPOS or any(not isinstance(x,str) for x in requested):
        raise ConnectionError(f'Choose up to {MAX_HOME_REPOS} repositories.')
    repos=[]
    for value in requested:
        value=value.strip().removeprefix('https://github.com/').removeprefix('http://github.com/').strip('/')
        value=re.sub(r'^(?:orgs|organizations)/', '', value)
        if value.endswith('.git'):value=value[:-4]
        if not GITHUB_REPO.match(value):raise ConnectionError(f'"{value[:80]}" is not owner/repository.')
        if value.lower() not in [r.lower() for r in repos]:repos.append(value)
    with LOCK:
        data=load();row=dict(data.get('github') or {})
        row['home_repos']=repos;data['github']=row;save_settings(data)
    import server
    server.start_github_refresh(force=True)
    return github_repos()

def sync_profiles(data,profiles):
    # Only our namespaced MCP entry changes; existing provider definitions are retained.
    for profile in profiles:
        path=context._home(profile)/'config.yaml'
        if not path.is_file() or path.is_symlink():raise ConnectionError('Agent configuration is missing or linked.')
        config=yaml.safe_load(path.read_text()) or {}
        if not isinstance(config,dict):raise ConnectionError('Invalid agent configuration.')
        mcp=config.get('mcp_servers') or {}
        if not isinstance(mcp,dict):raise ConnectionError('Invalid agent tool configuration.')
        enabled=any(profile in item.get('agents',[]) and not item.get('paused') and not item.get('removed') for item in data.values())
        for old_key in ('Scylax-connections','jarvis-connections'):mcp.pop(old_key,None)
        if enabled:
            mcp['scylax-connections']={'command':sys.executable,'args':[str(context.ROOT/'connection_runtime.py'),profile]}
            if os.environ.get('MPA_STAGING_RUNTIME')=='1':
                # Hermes deliberately filters inherited helper variables. Pass paths,
                # never dashboard credentials, through the server's explicit env.
                mcp['scylax-connections']['env']={'JMC_DATA_DIR':str(context.DATA_DIR),
                                                  'HERMES_HOME':str(context._home('default'))}
                import native_broker
                mcp['scylax-connections']['env'].update(native_broker.environment(profile,context.DATA_DIR))
        else:mcp.pop('scylax-connections',None)
        config['mcp_servers']=mcp
        import shlex
        hooks=config.get('hooks') or {}
        if not isinstance(hooks,dict):raise ConnectionError('Invalid agent hooks configuration.')
        pre=hooks.get('pre_tool_call') or []
        if not isinstance(pre,list):raise ConnectionError('Invalid pre-tool hooks.')
        pre=[hook for hook in pre if 'connection_guard.py' not in str(hook)]
        pre.append({'command':shlex.quote(sys.executable)+' '+shlex.quote(str(context.ROOT/'connection_guard.py')),'timeout':10})
        hooks['pre_tool_call']=pre;config['hooks']=hooks
        write_with_backup(path,yaml.safe_dump(config,sort_keys=False,allow_unicode=True))
    # The knowledge-base line in each agent's managed prompt follows the Obsidian assignment (agent_configs).
    sync=getattr(context.runtime(),'sync_agent_configs',None)
    if sync:sync()

def configure(body):
    provider=body.get('provider');action=body.get('action')
    if provider not in providers():raise ConnectionError('Unknown connection.')
    with LOCK:
        data=load();old=data.get(provider,{})
        row=dict(old)
        if action=='save':
            agents=body.get('agents',[])
            known={a['profile'] for a in context.roster()['agents']}
            if not isinstance(agents,list) or any(not isinstance(a,str) or a not in known for a in agents):raise ConnectionError('Choose known agents.')
            if provider in ('gmail','googlecalendar') and any(a not in ('default','assistant') for a in agents):raise ConnectionError('Mail and calendar access is limited to Atlas and Assistant.')
            access=body.get('access',old.get('access','read_only'))
            if access not in (MULTI_ACCOUNT_ACCESS if provider in MULTI_ACCOUNT else MULTI_ACCOUNT_ACCESS[1:]):raise ConnectionError('Choose a valid access level.')
            row['access']=access
            row['agents']=list(dict.fromkeys(agents));row['removed']=False
            if provider=='obsidian' and cloud_vault():
                row['vault']=cloud_vault()
            elif provider=='obsidian':
                raw=body.get('vault','')
                if not isinstance(raw,str) or not raw.strip():raise ConnectionError('Choose a local vault folder.')
                path=Path(raw).expanduser()
                if not path.is_absolute() or not path.is_dir() or path.is_symlink():raise ConnectionError('Choose an existing, absolute local vault folder.')
                if not (path/'.obsidian').is_dir():raise ConnectionError('That folder is not an Obsidian vault (.obsidian is missing).')
                row['vault']=str(path.resolve())
            elif provider=='azure_devops':
                import azure_devops
                org=body.get('organization','')
                if not isinstance(org,str) or not azure_devops.ORGANIZATION.fullmatch(org.strip()):raise ConnectionError('Enter the organization name from dev.azure.com/<organization>.')
                row['organization']=org.strip()
                auth=body.get('auth')
                if auth is not None:
                    if auth not in azure_devops.AUTH_MODES:raise ConnectionError('Choose how to sign in to Azure DevOps.')
                    row['auth']=auth
            elif native(provider):
                row.update(native(provider).settings_from(body))
            else:
                account=body.get('account','')
                if not isinstance(account,str) or not any(a['id']==account and a['status']=='ACTIVE' for a in safe_accounts(provider,accounts(True))):raise ConnectionError('Choose an active account.')
                row['account']=account
                if provider=='outlook':
                    from microsoft_comms import mailbox
                    row['mailbox']=mailbox(body.get('mailbox',old.get('mailbox')))
                if provider in ('zoho_mail','zoho_calendar') and 'region' in body:
                    from comms_sources import REGIONS
                    if not isinstance(body['region'],str) or body['region'] not in REGIONS:raise ConnectionError('Choose a supported Zoho data centre.')
                    row['region']=body['region']
                if row.get('extra_accounts'):  # an account cannot be both main and extra
                    row['extra_accounts']=[e for e in row['extra_accounts'] if e.get('account')!=account]
                    if not row['extra_accounts']:row.pop('extra_accounts')
                if provider in ('googlecalendar','zoho_calendar','outlook') and (account!=old.get('account') or row.get('mailbox')!=old.get('mailbox')):
                    row.pop('calendars',None)
                    row['calendar_revision']=int(old.get('calendar_revision') or 0)+1
        elif action in ('pause','resume'):row['paused']=action=='pause'
        elif action=='remove':row.update(removed=True,agents=[])
        else:raise ConnectionError('Unknown connection action.')
        data[provider]=row
        affected=set(old.get('agents',[]))|set(row.get('agents',[]))
        # Roll back both settings and affected profile files if any write fails.
        before={profile:(context._home(profile)/'config.yaml').read_bytes() for profile in affected}
        previous=CONFIG.read_bytes() if CONFIG.exists() else None
        try:
            save_settings(data);sync_profiles(data,affected)
        except Exception:
            for profile,raw in before.items():write_with_backup(context._home(profile)/'config.yaml',raw.decode())
            if previous is None:CONFIG.unlink(missing_ok=True)
            else:write_with_backup(CONFIG,previous.decode())
            raise
        context.audit('operator','connection.'+action,{'provider':provider,'agents':row.get('agents',[])})
    if provider in ('googlecalendar','zoho_calendar','gmail','zoho_mail','outlook'):
        import server
        server.start_comms_refresh(force=True)
    elif provider == 'github':
        import server
        server.start_github_refresh(force=True)
    return snapshot()

def connect(body):
    provider=body.get('provider')
    if provider not in providers() or provider in LOCAL_PROVIDERS:raise ConnectionError('Choose a supported online service.')
    args=['link',provider,'--no-browser','--no-wait']
    alias=body.get('alias','')
    if safe_accounts(provider,accounts()) and not alias:raise ConnectionError('Give the additional account a label.')
    if alias:
        if not isinstance(alias,str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,50}',alias):raise ConnectionError('Use letters, numbers, hyphens or underscores for the account label.')
        args+=['--alias',alias]
    result=run(args,allow_link=True)
    url=authorization_url(result)
    forget_recent_accounts()
    if not url:raise ConnectionError('No authorization link was returned. Refresh connections before trying again.')
    return {'url':url}

def authorization_url(value):
    if isinstance(value,str):
        parsed=urllib.parse.urlparse(value)
        if parsed.scheme=='https' and (parsed.hostname=='composio.dev' or (parsed.hostname or '').endswith('.composio.dev')):return value
    if isinstance(value,dict):
        for key in ('redirect_url','redirectUrl','login_url','loginUrl','authorization_url','url','link','data'):
            if key in value:
                url=authorization_url(value[key])
                if url:return url
    return None

def pending_session():
    try:
        session_file = Path.home()/'.composio'/'pending-login-session.json'
        if session_file.is_file():
            data = json.loads(session_file.read_text())
            url = data.get('loginUrl')
            if url:
                return {'url': url, 'expires_at': data.get('expiresAt')}
    except (OSError, ValueError):
        pass
    return None

def login(body=None):
    body = body or {}
    reset = bool(body.get('reset') or body.get('force'))
    with LOCK:
        if reset:
            proc = LOGIN.get('process')
            if proc and hasattr(proc, 'poll') and proc.poll() is None:
                try: proc.terminate()
                except OSError: pass
            LOGIN.update(pending=False, url=None, started=0, process=None)

        if LOGIN['pending']:
            if time.monotonic() - LOGIN.get('started', 0) > 600:
                LOGIN['pending'] = False
            else:
                url = LOGIN.get('url')
                if not url:
                    sess = pending_session()
                    if sess and sess.get('url'):
                        url = sess['url']
                        LOGIN['url'] = url
                if url:
                    return {'url': url, 'pending': True}

        result = run(['login', '--no-browser', '--no-wait', '--no-skill-install', '--yes'], allow_link=True)
        url = authorization_url(result)
        if not url:
            sess = pending_session()
            if sess and sess.get('url'):
                url = sess['url']
        if not url:
            raise ConnectionError('No sign-in link was returned. Refresh status before trying again.')
        LOGIN.update(pending=True, url=url, started=time.monotonic())

    def poll():
        try:
            proc = subprocess.Popen([cli(), 'login', '--poll', '--no-skill-install', '--yes'], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            with LOCK:
                LOGIN['process'] = proc
            proc.wait(timeout=660)
        except (OSError, subprocess.TimeoutExpired):
            pass
        finally:
            with LOCK:
                LOGIN.update(pending=False, url=None, process=None)
                forget_recent_accounts()
    threading.Thread(target=poll, daemon=True, name='composio-login-poll').start()
    return {'url': url, 'pending': True}


OPERATIONS={
 'github':{'repositories':'List repositories','issues':'Repository issues','pull_requests':'Repository pull requests'},
 'googlecalendar':{'calendars':'List calendars','events':'Upcoming events'},
 'slack':{'channels':'List channels','messages':'Recent channel messages'},
 'notion':{'search':'Search pages','page':'Read a page'},
 'gmail':{'messages':'Find messages','message':'Read message summary'},
 'obsidian':{'notes':'List or search notes','note':'Read a note'},
 'azure_devops':{'projects':'List projects','repositories':'List Git repositories (query: project name)','work_items':'Search work items'},
 'microsoft_security':{'incidents':'Active incidents','alerts':'New alerts','devices':'Devices (query: name prefix)','sign_ins':'Failed sign-ins (query: user principal name)'},
 'aws_security':{'findings':'New Security Hub findings','threats':'GuardDuty findings','instances':'EC2 instances (query: Name prefix)','user':'IAM user (query: user name)'},
 'aws_monitor':{'events':'CloudTrail events (query: event name)','alarms':'Alarms firing','log_groups':'Log groups (query: name prefix)','sign_ins':'Console sign-ins'},
 'gcp_security':{'findings':'Active findings (query: severity)','instances':'Compute instances (query: name prefix)','firewall':'Firewall rules open to the internet','iam':'IAM policy (query: member)'},
 'gcp_monitor':{'audit':'Admin activity (query: method)','failures':'Failed calls','alerts':'Alert policies','logs':'Log query (query: filter, default errors)'},
}

def proxy(provider,account,url,method='GET',payload=None,headers=()):
    args=['proxy',url,'--toolkit',provider,'--account',account,'--method',method]
    for header in headers:args+=['--header',header]
    if payload is not None:args+=['--data',json.dumps(payload)]
    result=run(args)
    if isinstance(result,dict):
        if result.get('successful') is False or result.get('error') or int(result.get('status_code',200) or 200)>=400:raise ConnectionError('The provider refused this request. Check permissions and account status.')
        result=result.get('data',result)
        # CLI proxy often wraps the provider response in a body field.
        if isinstance(result,dict) and 'body' in result:
            result=result['body']
            if isinstance(result,str):
                try:result=json.loads(result)
                except ValueError:pass
    return result

def read(body,profile=None):
    provider=body.get('provider');operation=body.get('operation');query=body.get('query','')
    if provider not in OPERATIONS:raise ConnectionError('Unsupported operation.')
    if operation not in OPERATIONS[provider]:
        # Agents stopped here believing the data was out of reach; the action search covers far more.
        raise ConnectionError('Unsupported operation. This tool offers '+', '.join(OPERATIONS[provider])+'. For anything else, find a read action with scylax_connection_search and run it with scylax_connection_execute_read.')
    if not isinstance(query,str) or len(query)>500:raise ConnectionError('Query must be under 500 characters.')
    settings=load();row=settings.get(provider,{})
    if row.get('paused') or row.get('removed'):raise ConnectionError('This connection is paused or removed.')
    if profile is not None and (profile not in row.get('agents',[]) or (provider in ('gmail','googlecalendar') and profile not in ('default','assistant'))):raise ConnectionError('This agent is not assigned to the connection.')
    q=urllib.parse.quote
    if provider=='obsidian':return vault_read(row,operation,query)
    if provider=='azure_devops':
        import azure_devops
        return {'provider':provider,'operation':operation,**azure_devops.read(row,operation,query)}
    module=native(provider)
    if module:
        if not module.ready(row):raise ConnectionError(module.setup_help(row))
        return {'provider':provider,'operation':operation,**module.read(row,operation,query)}
    def pick(catalog):
        if not body.get('account'):return selected(provider,settings,catalog)
        wanted=account_view(provider,row,body['account'])['account']
        return next((a for a in safe_accounts(provider,catalog) if a['id']==wanted),None)
    account=pick(accounts_for_read())
    # A recent list can miss an account that was only just reconnected, so confirm before refusing.
    if not account or account['status']!='ACTIVE':account=pick(accounts(True))
    if not account or account['status']!='ACTIVE':raise ConnectionError('Choose an active account first.')
    if profile is not None and provider in MULTI_ACCOUNT and account_view(provider,row,body.get('account')).get('access')=='home_only':raise ConnectionError('This account is not available to agents.')
    url='';payload=None;headers=[];method='GET'
    if provider=='github':
        if operation=='repositories':url='https://api.github.com/user/repos?per_page=30&sort=updated'
        else:
            clean_query=re.sub(r'^(?:https?://github\.com/)?(?:(?:orgs|organizations)/)?', '', (query or '').strip()).rstrip('/')
            if clean_query.endswith('.git'):clean_query=clean_query[:-4]
            if not re.fullmatch(r'[\w.-]+/[\w.-]+',clean_query):raise ConnectionError('Enter a repository as owner/repository.')
            url='https://api.github.com/repos/'+clean_query+('/issues' if operation=='issues' else '/pulls')+'?state=open&per_page=30'
    elif provider=='googlecalendar':
        url='https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=30' if operation=='calendars' else 'https://www.googleapis.com/calendar/v3/calendars/'+q(query or 'primary',safe='')+'/events?singleEvents=true&orderBy=startTime&maxResults=30&timeMin='+q(datetime.datetime.now(datetime.timezone.utc).isoformat(),safe='')
    elif provider=='slack':
        if operation=='channels':url='https://slack.com/api/conversations.list?limit=30&exclude_archived=true'
        else:
            if not re.fullmatch(r'[CGD][A-Z0-9]{5,30}',query):raise ConnectionError('Enter a Slack channel ID.')
            url='https://slack.com/api/conversations.history?limit=30&channel='+query
    elif provider=='notion':
        headers=['Notion-Version: 2022-06-28','Content-Type: application/json']
        if operation=='search':url='https://api.notion.com/v1/search';method='POST';payload={'page_size':30,**({'query':query} if query else {})}
        else:
            if not re.fullmatch(r'[a-fA-F0-9-]{32,36}',query):raise ConnectionError('Enter a Notion page ID.')
            url='https://api.notion.com/v1/blocks/'+query+'/children?page_size=50'
    elif provider=='gmail':
        url='https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=20&q='+q(query or 'in:inbox',safe='')
        if operation=='message':
            if not re.fullmatch(r'[a-zA-Z0-9_-]{1,100}',query):raise ConnectionError('Enter a message ID.')
            url='https://gmail.googleapis.com/gmail/v1/users/me/messages/'+query+'?format=metadata'
    data=proxy(provider,account['id'],url,method,payload,headers)
    if isinstance(data,dict) and data.get('ok') is False:raise ConnectionError('Provider rejected the operation; check account scopes.')
    # Bounded provider data; no arbitrary API passthrough or writes are exposed.
    return {'provider':provider,'operation':operation,'data':data}

def vault_read(row,operation,query):
    if not row.get('vault'):raise ConnectionError('Choose a vault first.')
    chosen=Path(row['vault'])
    if chosen.is_symlink():raise ConnectionError('The vault folder is now linked; choose it again.')
    root=chosen.resolve()
    if not root.is_dir() or not (root/'.obsidian').is_dir():raise ConnectionError('The vault is unavailable.')
    if operation=='note':
        rel=Path(query)
        if rel.is_absolute() or not query or any(p.startswith('.') or p=='..' for p in rel.parts) or '\\' in query:raise ConnectionError('Choose a relative Markdown note path.')
        path=(root/rel).resolve()
        if root not in path.parents or path.suffix.lower() not in ('.md','.canvas') or not path.is_file():raise ConnectionError('Note not found inside the vault.')
        if path.stat().st_size>256000:raise ConnectionError('Note is too large to preview (250 KB limit).')
        return {'data':{'path':query,'text':path.read_text(encoding='utf-8'),'version':__import__('hashlib').sha256(path.read_bytes()).hexdigest()}}
    notes=[];scanned=0
    for folder,dirs,files in os.walk(root,followlinks=False):
        dirs[:]=[d for d in dirs if not d.startswith('.') and not (Path(folder)/d).is_symlink()]
        for name in sorted(files):
            if not name.endswith('.md') or name.startswith('.'):continue
            path=Path(folder)/name
            if path.is_symlink():continue
            scanned+=1
            rel=str(path.relative_to(root))
            # File names and bounded note content are searched locally.
            hit=query.lower() in rel.lower()
            if query and not hit:
                try:
                    with path.open(encoding='utf-8',errors='replace') as f:hit=query.lower() in f.read(64000).lower()
                except OSError:continue
            if not query or hit:notes.append({'path':rel,'name':path.stem})
            if len(notes)>=50 or scanned>=5000:return {'data':{'notes':notes,'limited':True}}
    return {'data':{'notes':notes,'limited':False}}

def handle(req,method,path):
    try:
        if method=='GET':
            if path=='/api/integrations/wingman':
                import wingman_connection
                req._send(200,wingman_connection.pairing_status());return
            if path=='/api/connections/wingman':
                import wingman_connection
                req._send(200,wingman_connection.status());return
            if path=='/api/connections/actions':
                import connection_actions
                req._send(200,{'actions':connection_actions.list_actions()});return
            if path=='/api/connections/calendars':
                req._send(200,discover_calendars((req._query().get('provider') or [None])[0]));return
            if path=='/api/connections/github/repos':
                req._send(200,github_repos());return
            if path!='/api/connections':raise ConnectionError('Unknown connection route.')
            req._send(200,snapshot((req._query().get('refresh') or [''])[0]=='1'));return
        origin=req.headers.get('Origin')
        host=req.headers.get('Host','')
        if req.headers.get('Sec-Fetch-Site')=='cross-site' or (origin and origin not in ('http://'+host,'https://'+host)):
            req._send(403,{'error':'Cross-origin changes are not allowed'});return
        raw,error=(b'{}',None) if method=='DELETE' else req._read_body()
        if error:raise ConnectionError(error)
        try:body=json.loads(raw)
        except ValueError:raise ConnectionError('Body must be JSON.')
        if not isinstance(body,dict):raise ConnectionError('Body must be an object.')
        if path=='/api/integrations/wingman' and method=='DELETE':
            import wingman_connection
            result=wingman_connection.disconnect_pairing()
        elif path=='/api/integrations/wingman/connect':
            import wingman_relay
            result=wingman_relay.begin_pairing(body.get('access_level','read_only'))
        elif path=='/api/integrations/wingman/access':
            import wingman_connection
            result=wingman_connection.change_pairing_access(body.get('access_level'))
        elif path=='/api/connections/wingman/configure':
            import wingman_connection
            result=wingman_connection.configure(body)
        elif path=='/api/connections/wingman/pairing':
            import wingman_relay
            result=wingman_relay.begin_pairing(body.get('access_level','read_only'))
        elif path=='/api/connections/wingman/disconnect':
            import wingman_connection
            result=wingman_connection.disconnect_pairing()
        elif path.startswith('/api/connections/actions/'):
            import connection_actions
            verb=path.rsplit('/',1)[-1]
            if verb=='stage':result=connection_actions.stage(body)
            elif verb in ('approve','reject'):result=connection_actions.decide(body,verb)
            elif verb=='dismiss':result=connection_actions.dismiss(body)
            else:raise ConnectionError('Unknown action route.')
        elif path=='/api/connections/search':
            import connection_actions
            result=connection_actions.search(body)
        elif path=='/api/connections/schema':
            import connection_actions
            result=connection_actions.schema(body)
        elif path=='/api/connections/read-action':
            import connection_actions
            result=connection_actions.execute_read(body)
        elif path=='/api/connections/configure':result=configure(body)
        elif path=='/api/connections/calendars':result=save_calendars(body)
        elif path=='/api/connections/extra':result=save_extra_account(body)
        elif path=='/api/connections/github/repos':result=save_github_repos(body)
        elif path=='/api/connections/connect':result=connect(body)
        elif path=='/api/connections/login':result=login(body if isinstance(body,dict) else {})
        elif path=='/api/connections/catalogue/search':
            import connection_catalogue
            result=connection_catalogue.search(body)
        elif path=='/api/connections/catalogue/select':
            import connection_catalogue
            result=connection_catalogue.select(body)
        elif path=='/api/connections/logout':
            import connection_catalogue
            result=connection_catalogue.logout()
        elif path=='/api/connections/install':
            import connection_catalogue
            result=connection_catalogue.install()
        elif path=='/api/connections/disconnect':
            import connection_catalogue
            result=connection_catalogue.disconnect(body)
        elif path=='/api/connections/read':result=read(body)
        else:raise ConnectionError('Unknown connection route.')
        req._send(200,result)
    except (ConnectionError,ValueError) as e:req._send(400,{'error':str(e)[:250]})
    except Exception:req._send(500,{'error':'Connection request failed. No action was retried.'})
