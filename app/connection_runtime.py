"""Assigned connection tools with current permissions and owner action review."""
import sys
sys.dont_write_bytecode = True  # first, so nothing below is cached inside the signed bundle
import packaged_env  # noqa: F401  (Hermes filters this process's environment; see that module)
import json
import connections
import connection_tasks
import agent_post

profile=sys.argv[1] if len(sys.argv)>1 else ''

def visible(provider):
    """The accounts agents may use. Empty when none are open to them."""
    return [a for a in connections.linked_accounts(provider) if a['access']!='home_only']

def permitted():
    return [key for key,row in connections.load().items() if profile in row.get('agents',[]) and not row.get('paused') and not row.get('removed')
            and (key not in connections.MULTI_ACCOUNT or visible(key) or not connections.linked_accounts(key))]

def tools():
    try:own=agent_post.tool(profile)
    except Exception:own=None
    providers=permitted()
    if not providers:return [own] if own else []
    common={'provider':{'type':'string','enum':providers}}
    as_owner=(' Slack and Microsoft Teams messages sent this way appear from the owner, not from you: to post as yourself, use scylax_post_as_agent.' if own and {'slack','microsoft_teams'}&set(providers) else '')
    labels=sorted({a['label'] for p in providers if p in connections.MULTI_ACCOUNT and len(connections.linked_accounts(p))>1 for a in visible(p)})
    if labels:common['account']={'type':'string','description':'Gmail and Calendar only: which account to use ('+', '.join(labels)+'). Reads default to the first; changes must name one.'}
    def tool(name,description,props,required):
        return {'name':name,'description':description,'inputSchema':{'type':'object','properties':{**common,**props},'required':['provider',*required],'additionalProperties':False}}
    return [
      {'name':'scylax_connection_status','description':'List your assigned connections and permission levels.','inputSchema':{'type':'object','properties':{},'additionalProperties':False}},
      tool('scylax_connection_read','Quick reads of an assigned connection. For anything not listed, use scylax_connection_search then scylax_connection_execute_read. Operations: '+json.dumps({p:connections.OPERATIONS.get(p,{}) for p in providers}),{'operation':{'type':'string'},'query':{'type':'string','maxLength':500}},['operation']),
      tool('scylax_connection_search','Discover available service actions for an assigned connection.',{'query':{'type':'string','maxLength':1000}},['query']),
      tool('scylax_connection_schema','Inspect an action input schema before preparing an action.',{'slug':{'type':'string'}},['slug']),
      tool('scylax_connection_execute_read','Run a discovered GET, FETCH, LIST, SEARCH, READ, FIND, RETRIEVE, QUERY or CHECK action on the assigned account. For azure_devops, microsoft_security, aws_security, aws_monitor, gcp_security and gcp_monitor, run actions whose search result says kind "read". To total or rank records (most frequent, how many per value), add count_by with a field name (dots for nested, e.g. operation_name): the app pages through the results and returns counts per value instead of the records. A start_time/end_time range is counted a day at a time (busy days split further), and the result lists every window counted, with records and complete, as evidence. Changes use request_action.',{'slug':{'type':'string'},'arguments':{'type':'object'},'count_by':{'type':'string','maxLength':100},'max_pages':{'type':'integer','minimum':1,'maximum':50}},['slug','arguments']),
      tool('scylax_connection_request_action','Prepare a service action. In approval mode the owner reviews it in Integrations. Full access executes immediately. Do not resubmit an executing, uncertain or completed request.'+as_owner,{'slug':{'type':'string'},'arguments':{'type':'object'},'summary':{'type':'string','maxLength':500}},['slug','arguments']),
      {'name':'scylax_connection_result_part','description':'Read the next part of a large read result (it says result_id and how many parts).','inputSchema':{'type':'object','properties':{'result_id':{'type':'string'},'part':{'type':'integer','minimum':2}},'required':['result_id','part'],'additionalProperties':False}},
      {'name':'scylax_connection_action_status','description':'Check the submitted action without repeating it.','inputSchema':{'type':'object','properties':{'id':{'type':'string'}},'required':['id'],'additionalProperties':False}},
      *connection_tasks.tools(providers),
      *([own] if own else []),
    ]

def handle(message):
    method=message.get('method');params=message.get('params') or {}
    if method=='initialize':return {'protocolVersion':params.get('protocolVersion','2024-11-05'),'capabilities':{'tools':{'listChanged':False}},'serverInfo':{'name':'scylax-connections','version':'1.0'}}
    if method=='ping':return {}
    if method=='tools/list':return {'tools':tools()}
    if method=='tools/call':
        try:
            import connection_actions
            name=params.get('name');body=params.get('arguments') or {}
            import os
            if not isinstance(body,dict):raise ValueError('Arguments must be an object.')
            if os.environ.get('SCYLAX_NATIVE_BROKER') and (name in ('scylax_connection_status','scylax_connection_action_status') or body.get('provider') in ('azure_devops','microsoft_security')):
                import native_broker
                result=native_broker.request(profile,name,body)
                return {'content':[{'type':'text','text':json.dumps(result)}],'isError':False}
            if name=='scylax_connection_status':
                if body:raise ValueError('This tool takes no arguments.')
                state=connections.snapshot()
                result={'connections':[{**{k:v for k,v in item.items() if k in ('id','name','status','access')},**({'accounts':[{'label':a['label'],'access':a['access']} for a in visible(item['id'])]} if item.get('extra_accounts') else {})} for item in state['connections'] if profile in item.get('agents',[]) and item['id'] in permitted()]}
            elif name in ('scylax_connection_read','jarvis_connection_read'):
                if set(body)-{'provider','operation','query','account'}:raise ValueError('Invalid arguments.')
                result=connections.read(body,profile=profile)
                if body.get('provider')=='obsidian' and body.get('operation')=='note':
                    import hashlib
                    result['data']['version']=hashlib.sha256(result['data']['text'].encode()).hexdigest()
            elif name=='scylax_post_as_agent':result=agent_post.post(body,profile)
            elif name in connection_tasks.HANDLERS:result=connection_tasks.HANDLERS[name](body,profile)
            elif name=='scylax_connection_search':result=connection_actions.search(body,profile)
            elif name=='scylax_connection_schema':result=connection_actions.schema(body,profile)
            elif name=='scylax_connection_execute_read':result=connection_actions.execute_read(body,profile)
            elif name=='scylax_connection_request_action':result=connection_actions.stage(body,profile)
            elif name=='scylax_connection_result_part':result=connection_actions.result_part(body,profile)
            elif name=='scylax_connection_action_status':
                with connection_actions.db() as conn:
                    record=conn.execute('SELECT * FROM actions WHERE id=? AND profile=?',(body.get('id'),profile)).fetchone()
                    if not record:raise ValueError('Request not found for this agent.')
                    connection_actions.connection(record['provider'],profile)
                    result={'id':record['id'],'status':record['status'],'result':record['result']}
            else:raise ValueError('Unknown connection tool.')
            output=json.dumps(result,ensure_ascii=False)
            if len(output)>120000:output=output[:120000]+'\n[Result truncated at 120,000 characters]'
            return {'content':[{'type':'text','text':output}],'isError':False}
        except Exception as e:return {'content':[{'type':'text','text':str(e) if isinstance(e,ValueError) else 'Connection read failed.'}],'isError':True}
    raise ValueError('Unsupported MCP method.')

if __name__=='__main__':
    for line in sys.stdin.buffer:
        if len(line)>120000:continue
        try:
            msg=json.loads(line)
            if not isinstance(msg,dict) or msg.get('id') is None:continue
            response={'jsonrpc':'2.0','id':msg['id']}
            try:response['result']=handle(msg)
            except ValueError as e:response['error']={'code':-32601,'message':str(e)}
            print(json.dumps(response),flush=True)
        except (ValueError,TypeError):continue
