"""Adapters for the Alfred file and skill modules, using Scylax's real crew."""
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
# Writable state. The packaged app sets JMC_DATA_DIR to Application Support, because its
# bundle is read-only and signed. Source runs keep the historical <app>/data location.
DATA_DIR = Path(os.environ.get('JMC_DATA_DIR') or (ROOT / 'data'))

def get_data_dir():
    return DATA_DIR

def get_nx_dir():
    return ROOT

def runtime():
    main = sys.modules.get('__main__')
    if getattr(main, 'PROJECT_DIR', None) == ROOT:
        return main
    import server
    return server

def roster():
    return {'agents': [dict(a, profile=a['key'], short=a['name']) for a in runtime().CREW]}

def _home(profile):
    member = runtime().member_by_key(profile)
    if not member:
        raise ValueError('unknown agent')
    return member['home']

def hermes_source():
    return Path(os.environ.get('HERMES_SOURCE') or (Path.home()/'.hermes/hermes-agent'))

def audit(actor, action, detail):
    folder = DATA_DIR
    folder.mkdir(exist_ok=True)
    with (folder/'resource-audit.jsonl').open('a') as f:
        f.write(json.dumps(dict(at=time.time(), actor=actor, action=action, detail=detail))+'\n')
