#!/usr/bin/env python3
"""Stage local agent/model choices for the next dashboard runtime start.

Reads the dedicated dashboard home only. Never exports .env, auth.json, channels,
hooks, scheduled jobs or conversation databases.
"""
import json
from pathlib import Path
import runpy
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'app'))
from staging_agents import export_agents


def main():
    az = runpy.run_path(str(ROOT / 'scripts' / 'provision-staging.py'))['az']
    source = Path.home() / '.my-personal-assistant' / 'hermes'
    bundle = export_agents(source)
    target = az('containerapp', 'show', '-n', 'mpa-dashboard-staging', '-g', 'mpa-staging-rg',
                '--query', '{purpose:tags.purpose,port:properties.configuration.ingress.targetPort}')
    if target != {'purpose': 'mpa-dashboard-staging', 'port': 8900}:
        raise RuntimeError('Refusing a target that is not dashboard staging')
    key = az('storage', 'account', 'keys', 'list', '-g', 'mpa-staging-rg', '-n', 'mpastg53a0028b')[0]['value']
    common = ['--account-name', 'mpastg53a0028b', '--account-key', key, '--share-name', 'dashboard-state']
    az('storage', 'directory', 'create', *common, '--name', 'configuration')
    with tempfile.NamedTemporaryFile(mode='w', suffix='.json') as file:
        json.dump(bundle, file)
        file.flush()
        az('storage', 'file', 'upload', *common, '--source', file.name, '--path', 'configuration/agents.json')
    print('Staged agent/model configuration for', len(bundle['agents']), 'profiles.')
    print(json.dumps({k: a['config']['model'] for k, a in bundle['agents'].items()}))


if __name__ == '__main__':
    main()
