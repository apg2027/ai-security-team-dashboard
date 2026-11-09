"""MCP adapter for the local Wingman broker; each agent gets its own browser group."""
import sys
sys.dont_write_bytecode = True  # first, so nothing below is cached inside the signed bundle
import packaged_env  # noqa: F401  (Hermes filters this process's environment; see that module)
import json
import wingman_connection as wingman
profile=sys.argv[1] if len(sys.argv)>1 else ''
for line in sys.stdin.buffer:
    if len(line)>1000000:continue
    request={}
    try:
        request=json.loads(line)
        if not isinstance(request,dict) or request.get('id') is None:continue
        method=request.get('method');params=request.get('params') or {};reply={'jsonrpc':'2.0','id':request['id']}
        if method=='initialize':result={'protocolVersion':params.get('protocolVersion','2024-11-05'),'capabilities':{'tools':{}},'serverInfo':{'name':'scylax-wingman','version':'1.0'}}
        elif method=='ping':result={}
        elif method=='tools/list':
            try:tools=wingman.definitions(profile)
            except ValueError:tools=[]
            result={'tools':[{'name':'wingman_status','description':'Check your Wingman connection, lock and extension status.','inputSchema':{'type':'object','properties':{}}},*tools]}
        elif method=='tools/call':
            try:
                wingman.granted(profile)
                output=wingman.status() if params.get('name')=='wingman_status' else wingman.call(profile,params.get('name'),params.get('arguments') or {})
                result={'content':[{'type':'text','text':json.dumps(output,ensure_ascii=False)}],'isError':False}
            except Exception as e:result={'content':[{'type':'text','text':str(e) if isinstance(e,ValueError) else 'Wingman request failed.'}],'isError':True}
        else:raise ValueError('Unsupported method.')
        reply['result']=result
    except ValueError:reply={'jsonrpc':'2.0','id':request.get('id'),'error':{'code':-32601,'message':'Invalid Wingman request.'}}
    print(json.dumps(reply),flush=True)
