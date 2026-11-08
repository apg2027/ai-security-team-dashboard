"""Documents and agent knowledge routes, backed by local files."""
import hashlib
import json
import os
import threading
from pathlib import Path
import yaml
import resource_context as context
import resource_files
import resource_skills

routes = {}
lock = threading.RLock()

class ApiError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message

def route(method, path):
    def register(fn):
        routes[method, path] = fn
        return fn
    return register

resource_files.register(route, ApiError)
resource_skills.register(route, ApiError)

@route('GET', '/api/resources/documents')
def documents(req, query, body):
    app=context.runtime()
    data=app.content_shelves([])
    for shelf in data['shelves']:
        for doc in shelf['docs']:
            path,_=app.safe_doc_path(shelf['agent'],doc['file'])
            doc['excerpt']=path.read_text(encoding='utf-8',errors='replace')[:500]
    return data

@route('GET', '/api/resources/document')
def read_doc(req, query, body):
    app=context.runtime()
    path,error=app.safe_doc_path(query.get('agent'),query.get('file'))
    if error: raise ApiError(400,error)
    if not path.is_file(): raise ApiError(404,'Document not found')
    return dict(text=path.read_text(), version=hashlib.sha256(path.read_bytes()).hexdigest())

@route('POST', '/api/resources/document')
def save_doc(req, query, body):
    app=context.runtime()
    path,error=app.safe_doc_path(body.get('agent'),body.get('file'))
    if error: raise ApiError(400,error)
    if path.suffix.lower()!='.md': raise ApiError(400,'Documents must use .md')
    text=body.get('text')
    if not isinstance(text,str) or len(text.encode())>2*1024*1024: raise ApiError(400,'Document must be text under 2 MB')
    version=hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None
    if version != body.get('version'): raise ApiError(409,'Document changed or already exists. Reopen it before saving.')
    if body.get('status','Saved') not in ('Saved','From chat','In review','Delivered'): raise ApiError(400,'Unknown document status')
    resource_files.write_with_backup(path,text)
    meta_path=context.ROOT/'data'/'document-status.json'
    meta=json.loads(meta_path.read_text()) if meta_path.exists() else {}
    status=body.get('status','Saved')
    if status not in ('Saved','From chat','In review','Delivered'): raise ApiError(400,'Unknown document status')
    meta[body['agent']+'/'+path.name]=status
    resource_files.write_with_backup(meta_path,json.dumps(meta,indent=2))
    context.audit('operator','document.save',{'agent':body['agent'],'file':path.name})
    return dict(ok=True,version=hashlib.sha256(path.read_bytes()).hexdigest())

@route('GET','/api/resources/knowledge')
def knowledge(req,query,body):
    # These are the actual memories Hermes reads, not a separate dashboard-only store.
    return {'agents':[{'agent':a['profile'],'name':a['name'],'files':[
        {'path':rel,'exists':(context._home(a['profile'])/rel).is_file()}
        for rel in ('memories/USER.md','memories/MEMORY.md')]} for a in context.roster()['agents']]}

def handle(req,method,path):
    try:
        fn=routes.get((method,path))
        if fn is None: raise ApiError(404,'Unknown resource action')
        body={}
        if method=='POST':
            origin=req.headers.get('Origin')
            host=req.headers.get('Host','')
            if req.headers.get('Sec-Fetch-Site')=='cross-site' or (origin and origin not in ('http://'+host,'https://'+host)):
                raise ApiError(403,'Cross-origin changes are not allowed')
            raw,error=req._read_body()
            if error: raise ApiError(400,error)
            try: body=json.loads(raw or b'{}')
            except ValueError: raise ApiError(400,'Body must be JSON')
            if not isinstance(body,dict): raise ApiError(400,'Body must be an object')
        query={k:v[0] for k,v in req._query().items()}
        with lock:
            if path=='/api/files/write':
                rel=str(body.get('path',''))
                rec=next((a for a in context.roster()['agents'] if a['code']==body.get('agent')),None)
                if rec and resource_files._resolve(rec['profile'],rel).exists() and body.get('mtime') is None:
                    raise ApiError(409,'Open the file before saving')
                if rel.endswith(('.yaml','.yml')):
                    try: parsed=yaml.safe_load(body.get('text',''))
                    except yaml.YAMLError: raise ApiError(400,'Invalid YAML')
                    if not isinstance(parsed,dict): raise ApiError(400,'Configuration must be a YAML mapping')
            result=fn(req,query,body)
        req._send(200,result)
    except ApiError as error: req._send(error.status,{'error':error.message})
    except (ValueError,TypeError,UnicodeError) as error: req._send(400,{'error':str(error)})

@route('GET','/api/resources/browse')
def browse(req,query,body):
    rec=next((a for a in context.roster()['agents'] if a['code']==query.get('agent')),None)
    if not rec: raise ApiError(404,'Unknown agent')
    rel=query.get('path','')
    if not rel.startswith('skills/'): raise ApiError(400,'Only skill folders can be browsed')
    p=resource_files._resolve(rec['profile'],rel)
    if not p.is_dir(): raise ApiError(404,'Folder not found')
    return {'files':[{'name':f.name,'path':str(f.relative_to(context._home(rec['profile']))),'directory':f.is_dir()} for f in sorted(p.iterdir()) if not f.is_symlink() and not f.name.startswith('.')]}
