#!/usr/bin/env python3
"""Provision only the independent dashboard staging app. Never read a Hermes home."""
import argparse
import json
import os
import re
from pathlib import Path
import secrets
import subprocess
import tempfile

GROUP = 'mpa-staging-rg'
APP = 'mpa-dashboard-staging'
ENVIRONMENT = 'mpa-staging-env'
STORAGE = 'mpastg53a0028b'
REGISTRY = 'agentboxsharedacr'


def az(*args):
    result = subprocess.run(['az', *args, '--only-show-errors', '-o', 'json'],
                            capture_output=True, text=True)
    if result.returncode:
        # Azure errors may contain submitted secrets. Keep stderr private.
        code = re.search(r'\(([A-Za-z][A-Za-z0-9_.]+)\)', result.stderr)
        raise RuntimeError('Azure operation failed: ' + ' '.join(args[:3])
                           + (' (' + code.group(1) + ')' if code else ''))
    return json.loads(result.stdout) if result.stdout.strip() else None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--image', required=True)
    args = parser.parse_args()
    if not args.image.startswith('agentboxsharedacr.azurecr.io/mpa-dashboard:'):
        parser.error('Use an mpa-dashboard image from the shared registry')
    # Refuse overwriting an existing app; routine releases use promote-staging.sh.
    existing = az('containerapp', 'list', '-g', GROUP, '--query', '[].name')
    if APP in existing:
        raise RuntimeError('Staging app already exists; use promote-staging.sh')
    identity = az('identity', 'show', '-n', 'mpa-staging-pull', '-g', GROUP)
    registry = az('acr', 'show', '-n', REGISTRY)
    az('role', 'assignment', 'create', '--assignee-object-id', identity['principalId'],
       '--assignee-principal-type', 'ServicePrincipal', '--role', 'AcrPull',
       '--scope', registry['id'])
    az('storage', 'share-rm', 'create', '-g', GROUP, '--storage-account', STORAGE,
       '-n', 'dashboard-state', '--quota', '10')
    key = az('storage', 'account', 'keys', 'list', '-g', GROUP, '-n', STORAGE)[0]['value']
    az('containerapp', 'env', 'storage', 'set', '-g', GROUP, '-n', ENVIRONMENT,
       '--storage-name', 'dashboard-state', '--azure-file-account-name', STORAGE,
       '--azure-file-account-key', key, '--azure-file-share-name', 'dashboard-state',
       '--access-mode', 'ReadWrite')
    environment = az('containerapp', 'env', 'show', '-g', GROUP, '-n', ENVIRONMENT)
    token = secrets.token_urlsafe(32)
    config = {
        'name': APP, 'location': 'westeurope',
        'tags': {'purpose': APP, 'environment': 'staging', 'project': 'my-personal-assistant'},
        'identity': {'type': 'UserAssigned', 'userAssignedIdentities': {identity['id']: {}}},
        'properties': {
            'managedEnvironmentId': environment['id'],
            'configuration': {
                'activeRevisionsMode': 'Multiple',
                'ingress': {'external': True, 'targetPort': 8900, 'transport': 'http',
                            'allowInsecure': False, 'traffic': [{'latestRevision': True, 'weight': 100}]},
                'secrets': [{'name': 'dashboard-token', 'value': token}],
                'registries': [{'server': registry['loginServer'], 'identity': identity['id']}],
            },
            'template': {
                'revisionSuffix': 'bootstrap', 'terminationGracePeriodSeconds': 60,
                'scale': {'minReplicas': 1, 'maxReplicas': 1},
                'containers': [{
                    'name': 'dashboard', 'image': args.image,
                    'command': ['/opt/hermes/.venv/bin/python'],
                    'args': ['/opt/jarvis/app/staging_runtime.py'],
                    'env': [{'name': 'JMC_TOKEN', 'secretRef': 'dashboard-token'}],
                    'resources': {'cpu': 1.0, 'memory': '2Gi'},
                    'volumeMounts': [{'volumeName': 'state', 'mountPath': '/opt/data'}],
                    'probes': [{'type': kind, 'httpGet': {'path': '/healthz', 'port': 8900},
                                'initialDelaySeconds': 15, 'periodSeconds': 10,
                                'timeoutSeconds': 5, 'failureThreshold': 12}
                               for kind in ('Readiness', 'Liveness')],
                }],
                'volumes': [{'name': 'state', 'storageType': 'AzureFile',
                             'storageName': 'dashboard-state'}],
            },
        },
    }
    # Retain the access token locally before provisioning, including if Azure returns slowly.
    access_file = Path(__file__).resolve().parents[1] / 'app/data/staging-access.json'
    access_file.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(access_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, 'w') as file:
        json.dump({'app': APP, 'token': token}, file)
    with tempfile.NamedTemporaryFile(mode='w', suffix='.yaml') as file:
        json.dump(config, file)
        file.flush()
        result = az('containerapp', 'create', '-g', GROUP, '-n', APP, '--yaml', file.name)
    host = result['properties']['configuration']['ingress']['fqdn']
    revision = result['properties']['latestRevisionName']
    az('containerapp', 'ingress', 'traffic', 'set', '-g', GROUP, '-n', APP,
       '--revision-weight', revision + '=100')
    access = json.loads(access_file.read_text())
    access['url'] = 'https://' + host
    access['launchUrl'] = access['url'] + '/?k=' + access['token']
    access_file.write_text(json.dumps(access, indent=2))
    print('Created https://' + host)
    print('Access token saved in ignored app/data/staging-access.json (mode 0600).')


if __name__ == '__main__':
    main()
