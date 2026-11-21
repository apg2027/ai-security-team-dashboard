#!/usr/bin/env python3
"""Store only the dedicated staging web login credential; never restart a gateway."""
import json
import os
from pathlib import Path
import runpy
import sys
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'app'))
from staging_login import ORIGIN


def main():
    source = ROOT / 'app/data/staging-login-registration.json'
    if source.stat().st_mode & 0o077:
        raise ValueError('Private sign-in registration must have mode 0600')
    registration = json.loads(source.read_text())
    if registration.get('callback') != ORIGIN + '/auth/callback':
        raise ValueError('Refusing a non-staging callback')
    for key in ('appId', 'tenantId', 'allowedUserId'):
        UUID(registration[key])
    if not registration.get('clientSecret'):
        raise ValueError('Staging sign-in credential is missing')
    az = runpy.run_path(str(ROOT / 'scripts/provision-staging.py'))['az']
    target = az('containerapp', 'show', '-g', 'mpa-staging-rg', '-n', 'mpa-dashboard-staging',
                '--query', '{purpose:tags.purpose,port:properties.configuration.ingress.targetPort}')
    if target != {'purpose': 'mpa-dashboard-staging', 'port': 8900}:
        raise ValueError('Refusing any target other than dashboard staging')
    az('containerapp', 'secret', 'set', '-g', 'mpa-staging-rg', '-n', 'mpa-dashboard-staging',
       '--secrets', 'staging-web-client-secret=' + registration['clientSecret'])
    references = [{'name': 'MPA_LOGIN_ENABLED', 'value': '1'},
                  {'name': 'MPA_LOGIN_CLIENT_ID', 'value': registration['appId']},
                  {'name': 'MPA_LOGIN_TENANT_ID', 'value': registration['tenantId']},
                  {'name': 'MPA_LOGIN_ALLOWED_USER_ID', 'value': registration['allowedUserId']},
                  {'name': 'MPA_LOGIN_CLIENT_SECRET', 'secretRef': 'staging-web-client-secret'}]
    path = ROOT / 'app/data/staging-login-env.json'
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, 'w') as file:
        json.dump(references, file, indent=2)
    print('Stored the staging-only web sign-in secret. No gateway restarted.')
    print('Apply private app/data/staging-login-env.json during the staging image rollout.')


if __name__ == '__main__':
    main()
