#!/usr/bin/env python3
"""Remove and recreate the Azure staging dashboard using an encrypted snapshot."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import urlopen


REPO = Path(__file__).resolve().parents[1]
SUBSCRIPTION = '53a0028b-bf86-4a18-8579-98c4d364f3dd'
GROUP = 'mpa-staging-rg'
APP = 'mpa-dashboard-staging'
ENVIRONMENT = 'mpa-staging-env'
REGISTRY = 'agentboxsharedacr'
APP_ID = f'/subscriptions/{SUBSCRIPTION}/resourceGroups/{GROUP}/providers/Microsoft.App/containerApps/{APP}'
ENV_ID = f'/subscriptions/{SUBSCRIPTION}/resourceGroups/{GROUP}/providers/Microsoft.App/managedEnvironments/{ENVIRONMENT}'
HOST = re.compile(r'mpa-dashboard-staging\.[a-z0-9-]+\.westeurope\.azurecontainerapps\.io')
IMAGE = re.compile(r'agentboxsharedacr\.azurecr\.io/mpa-dashboard:([0-9a-f]{40})')
TARGET = ('-g', GROUP, '-n', APP)


def run(*command, label, data=None):
    result = subprocess.run(command, input=data, capture_output=True,
                            env={**os.environ, 'AZURE_LOGGING_ENABLE_LOG_FILE': 'false'})
    if result.returncode:
        # CLI output can include configuration and secret values.
        raise RuntimeError(f'{label} failed (exit {result.returncode}).')
    return result.stdout


def az(*args, label):
    output = run('az', *args, '--subscription', SUBSCRIPTION, '--only-show-errors',
                 '-o', 'json', label=label)
    return json.loads(output) if output.strip() else None


def get_app():
    return az('containerapp', 'list', '-g', GROUP, '--query', f"[?name=='{APP}'] | [0]",
              label='Read the staging app')


def validate_app(app):
    props = app['properties']
    ingress = props['configuration']['ingress']
    environment = props.get('environmentId') or props.get('managedEnvironmentId')
    identity = app['identity']
    if (app['id'].lower() != APP_ID.lower() or environment.lower() != ENV_ID.lower()
            or app['tags'].get('purpose') != APP or ingress['targetPort'] != 8900
            or not ingress.get('external') or not HOST.fullmatch(ingress['fqdn'])
            or identity['type'] != 'UserAssigned' or not identity['userAssignedIdentities']):
        raise RuntimeError('Azure returned an unexpected staging target.')
    return props


def build_sha(template):
    containers = template['containers']
    if len(containers) == 1 and containers[0]['name'] == 'dashboard':
        match = IMAGE.fullmatch(containers[0]['image'])
        if match:
            return match.group(1)
    raise RuntimeError('Expected a single dashboard container with a commit-tagged staging image.')


def image_digest(sha):
    digest = az('acr', 'repository', 'show', '-n', REGISTRY, '--image', f'mpa-dashboard:{sha}',
                '--query', 'digest', label='Verify the dashboard image in ACR')
    if not isinstance(digest, str) or not re.fullmatch(r'sha256:[0-9a-f]{64}', digest):
        raise RuntimeError('ACR returned an unexpected image digest.')
    return digest


def capture(app, props):
    config = props['configuration']
    ingress = config['ingress']
    traffic = ingress['traffic']
    if (len(traffic) != 1 or traffic[0]['weight'] != 100 or traffic[0].get('label')
            or ingress.get('customDomains') or not props.get('latestReadyRevisionName')
            or props['latestRevisionName'] != props['latestReadyRevisionName']
            or (not traffic[0].get('latestRevision')
                and traffic[0].get('revisionName') != props['latestRevisionName'])):
        raise RuntimeError('Expected one ready revision serving all traffic on the default hostname.')
    active = az('containerapp', 'revision', 'list', *TARGET, '--query', '[?properties.active].name',
                label='Check the active staging revision')
    if active != [props['latestRevisionName']]:
        raise RuntimeError('Expected exactly one active staging revision. Teardown cancelled.')

    sha = build_sha(props['template'])
    digest = image_digest(sha)
    # Keep Key Vault references as references, even if Azure returns resolved values.
    definitions = config.get('secrets') or []
    values = {item['name']: item for item in az('containerapp', 'secret', 'list', *TARGET,
                                               '--show-values', label='Read staging app secrets')}
    secrets = []
    for definition in definitions:
        name = definition['name']
        secret = values.get(name, {})
        reference = {**secret, **{k: v for k, v in definition.items() if v is not None}}
        if reference.get('keyVaultUrl') and reference.get('identity'):
            secrets.append({k: reference[k] for k in ('name', 'keyVaultUrl', 'identity')})
        elif not reference.get('keyVaultUrl') and isinstance(secret.get('value'), str) and secret['value']:
            secrets.append({'name': name, 'value': secret['value']})
        else:
            raise RuntimeError('Azure omitted a secret value or Key Vault identity. Teardown cancelled.')
    if set(values) != {item['name'] for item in secrets}:
        raise RuntimeError('The app secrets changed while they were being read. Teardown cancelled.')

    restore_ingress = {**ingress, 'traffic': [{'latestRevision': True, 'weight': 100}]}
    restore_ingress.pop('fqdn', None)
    restore_config = {**config, 'secrets': secrets, 'ingress': restore_ingress}
    restore_props = {k: props[k] for k in ('workloadProfileName', 'patchingMode', 'delegatedIdentities')
                     if props.get(k) is not None}
    restore_props.update(managedEnvironmentId=ENV_ID, configuration=restore_config,
                         template=props['template'])
    definition = {
        'name': APP,
        'location': app['location'],
        'tags': app['tags'],
        'identity': {'type': 'UserAssigned', 'userAssignedIdentities': {
            key: {} for key in app['identity']['userAssignedIdentities']
        }},
        'properties': restore_props,
    }
    return {'version': 1, 'appId': APP_ID, 'host': ingress['fqdn'],
            'digest': digest, 'definition': definition}


def save_snapshot(snapshot, archive, identity):
    recipient = run('age-keygen', '-y', str(identity), label='Read the age recipient').decode().strip()
    payload = json.dumps(snapshot).encode()
    encrypted = run('age', '-r', recipient, data=payload, label='Encrypt the restore snapshot')
    archive.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(archive, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, 'wb') as file:
            file.write(encrypted)
            file.flush()
            os.fsync(file.fileno())
        if run('age', '-d', '-i', str(identity), str(archive), label='Verify the snapshot') != payload:
            raise RuntimeError('The encrypted snapshot did not round trip. Teardown cancelled.')
    except BaseException:
        archive.unlink()
        raise


@contextmanager
def deployment_lock():
    common_dir = run('git', '-C', str(REPO), 'rev-parse', '--path-format=absolute', '--git-common-dir',
                     label='Locate the Git deployment lock').decode().strip()
    lock = Path(common_dir) / 'mpa-staging-deploy.lock'
    try:
        descriptor = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise RuntimeError('A staging deployment lock exists. Finish the other deployment first.') from None
    try:
        with os.fdopen(descriptor, 'w') as file:
            file.write(f'{os.getpid()}\n')
        yield
    finally:
        lock.unlink(missing_ok=True)


def down(archive, identity):
    app = get_app()
    if app is None:
        print('The staging app is already absent.')
        return
    if archive.exists():
        raise RuntimeError('The snapshot path already exists. Choose a new path to save this deployment.')
    props = validate_app(app)
    snapshot = capture(app, props)
    save_snapshot(snapshot, archive, identity)
    print(f'Encrypted restore snapshot saved to {archive}.', flush=True)
    current = get_app()
    if (current is None or validate_app(current) != props
            or current.get('identity') != app.get('identity')
            or current.get('systemData') != app.get('systemData')):
        raise RuntimeError('The app changed during snapshot creation. Teardown cancelled.')
    az('containerapp', 'delete', *TARGET, '--yes', label='Delete the staging dashboard app')
    if get_app() is not None:
        raise RuntimeError('Azure still reports the staging app. Wait for deletion before restoring.')
    print(f'Deleted {GROUP}/{APP}.')


def wait_for_health(host, sha):
    url = f'https://{host}/healthz'
    deadline = time.monotonic() + 300
    while time.monotonic() < deadline:
        try:
            with urlopen(url, timeout=10) as response:
                if response.geturl() == url and response.status == 200:
                    health = json.loads(response.read(65536))
                    if health.get('ok') is True and health.get('buildSha') == sha:
                        return
        except (OSError, URLError, ValueError, AttributeError):
            pass
        time.sleep(5)
    raise RuntimeError('The expected build did not pass /healthz within five minutes. The snapshot is available for recovery.')


def up(archive, identity):
    snapshot = json.loads(run('age', '-d', '-i', str(identity), str(archive), label='Decrypt the restore snapshot'))
    definition = snapshot['definition']
    props = definition['properties']
    sha = build_sha(props['template'])
    host = snapshot['host']
    if (snapshot['version'] != 1 or snapshot['appId'] != APP_ID or definition['name'] != APP
            or props['managedEnvironmentId'] != ENV_ID or not HOST.fullmatch(host)):
        raise RuntimeError('The snapshot is for a different Azure target or version.')
    app = get_app()
    if app is None:
        environment_host = az('containerapp', 'env', 'show', '-g', GROUP, '-n', ENVIRONMENT,
                              '--query', 'properties.defaultDomain', label='Check the retained staging environment')
        if f'{APP}.{environment_host}' != host:
            raise RuntimeError('The retained environment would give the app a different hostname.')
        if image_digest(sha) != snapshot['digest']:
            raise RuntimeError('The saved image tag no longer refers to the original image.')
        print(f'Recreating {GROUP}/{APP} from image {sha}.', flush=True)
        # The CLI requires a YAML path. This file is private and removed when the call exits.
        with tempfile.NamedTemporaryFile(suffix='.yaml', mode='w') as file:
            json.dump(definition, file)
            file.flush()
            az('containerapp', 'create', *TARGET, '--yaml', file.name,
               label='Recreate the staging dashboard app')
        app = get_app()

    current = validate_app(app)
    if (current['configuration']['ingress']['fqdn'] != host
            or build_sha(current['template']) != sha):
        raise RuntimeError('A staging app with a different hostname or image already exists.')
    wait_for_health(host, sha)
    current = validate_app(get_app())
    revision = current['latestReadyRevisionName']
    if not revision or revision != current['latestRevisionName'] or build_sha(current['template']) != sha:
        raise RuntimeError('Azure has not marked the restored revision ready.')
    traffic = current['configuration']['ingress']['traffic']
    if (len(traffic) != 1 or traffic[0]['weight'] != 100 or traffic[0].get('label')
            or (not traffic[0].get('latestRevision') and traffic[0].get('revisionName') != revision)):
        raise RuntimeError('The restored revision does not receive all dashboard traffic.')
    if traffic[0].get('latestRevision'):
        az('containerapp', 'ingress', 'traffic', 'set', *TARGET, '--revision-weight', f'{revision}=100',
           label='Pin staging traffic to the restored revision')
    print(f'Healthy at https://{host} (build {sha}).')


def main():
    parser = argparse.ArgumentParser(description=__doc__, epilog=(
        'plan lists the target without reading secrets. down needs --yes and an unused snapshot path. '
        'up uses the same snapshot and age identity. Create an identity with age-keygen -o PATH '
        'and keep it outside the repository. Retain the environment, Azure Files, identities and registry.'))
    parser.add_argument('action', choices=('plan', 'down', 'up'))
    parser.add_argument('--snapshot', type=Path, default=REPO / 'app/data/staging-restore.age')
    parser.add_argument('--identity', type=Path, help='path to the private age identity')
    parser.add_argument('--yes', action='store_true', help='confirm removal of the staging Container App')
    args = parser.parse_args()
    if args.action == 'plan':
        app = get_app()
        if app is None:
            print(f'{GROUP}/{APP} is absent.')
        else:
            props = validate_app(app)
            print(f'down removes {GROUP}/{APP} only.')
            print(f"Current host: {props['configuration']['ingress']['fqdn']}")
            print(f"Current image: {props['template']['containers'][0]['image']}")
        return
    if not args.identity or not args.identity.expanduser().is_file():
        parser.error('down and up require --identity pointing to an age identity file')
    if args.action == 'down' and not args.yes:
        parser.error('down requires --yes to confirm deletion of the staging Container App')
    archive = args.snapshot.expanduser().absolute()
    identity = args.identity.expanduser().resolve()
    with deployment_lock():
        action = down if args.action == 'down' else up
        action(archive, identity)


if __name__ == '__main__':
    try:
        main()
    except RuntimeError as exc:
        sys.exit(str(exc))
    except (OSError, TypeError, KeyError, ValueError):
        sys.exit('Could not read the deployment, snapshot, or local files. Check the inputs and Azure state before retrying.')
