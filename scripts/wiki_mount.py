#!/usr/bin/env python3
"""Add the LLM wiki shares to a Container App's template (same layout as Alfred).

Reads `az containerapp show -o json` on stdin and prints a YAML patch for
`az containerapp update --yaml`: the writable wiki share at VAULT_PATH, the
read-only sources share at VAULT_PATH/sources, and OBSIDIAN_VAULT_PATH (plus
OBSIDIAN_VAULT_NAME, the Mac vault's name for obsidian:// links). Running it
again replaces the same entries instead of adding duplicates.

Usage: wiki_mount.py WIKI_STORAGE SOURCES_STORAGE [VAULT_NAME] < app.json > patch.yaml
"""
import copy
import json
import sys

VAULT_PATH = '/opt/obsidian-vault'
WIKI_VOLUME = 'obsidian-wiki'
SOURCES_VOLUME = 'obsidian-sources'


def _replace(items, key, value, new):
    return [item for item in items or [] if item.get(key) != value] + [new]


def patch(app, wiki_storage, sources_storage, vault_name=''):
    template = copy.deepcopy(app['properties']['template'])
    containers = template.get('containers') or []
    if not containers:
        raise ValueError('The Container App has no containers to mount the wiki into.')
    volumes = template.get('volumes') or []
    for name, storage in ((WIKI_VOLUME, wiki_storage), (SOURCES_VOLUME, sources_storage)):
        volumes = _replace(volumes, 'name', name, {'name': name, 'storageType': 'AzureFile', 'storageName': storage})
    jarvis = containers[0]
    mounts = jarvis.get('volumeMounts') or []
    mounts = _replace(mounts, 'volumeName', WIKI_VOLUME, {'volumeName': WIKI_VOLUME, 'mountPath': VAULT_PATH})
    mounts = _replace(mounts, 'volumeName', SOURCES_VOLUME,
                      {'volumeName': SOURCES_VOLUME, 'mountPath': VAULT_PATH + '/sources'})
    env = _replace(jarvis.get('env'), 'name', 'OBSIDIAN_VAULT_PATH', {'name': 'OBSIDIAN_VAULT_PATH', 'value': VAULT_PATH})
    env = [e for e in env if e.get('name') != 'OBSIDIAN_VAULT_NAME']
    if vault_name:
        env.append({'name': 'OBSIDIAN_VAULT_NAME', 'value': vault_name})
    jarvis.update(volumeMounts=mounts, env=env)
    template.update(containers=containers, volumes=volumes)
    return {'properties': {'template': template}}


def _yaml(value):
    # JSON is valid YAML, so the patch needs no YAML library on the operator's Mac.
    return json.dumps(value, indent=2) + '\n'


if __name__ == '__main__':
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__.strip().splitlines()[-1])
    sys.stdout.write(_yaml(patch(json.load(sys.stdin), *sys.argv[1:])))
