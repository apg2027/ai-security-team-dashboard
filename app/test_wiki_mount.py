"""The Container App patch that mounts the Azure Files wiki (scripts/wiki_mount.py)."""
import json
import subprocess
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / 'scripts' / 'wiki_mount.py'
sys.path.insert(0, str(SCRIPT.parent))
import wiki_mount  # noqa: E402


def app():
    return {'properties': {'template': {
        'containers': [{'name': 'jarvis', 'image': 'acr/jarvis:abc', 'env': [{'name': 'JMC_BIND', 'value': '0.0.0.0'}],
                        'volumeMounts': [{'volumeName': 'data', 'mountPath': '/data'}]}],
        'volumes': [{'name': 'data', 'storageType': 'AzureFile', 'storageName': 'jarvis-data'}],
        'scale': {'minReplicas': 1, 'maxReplicas': 1}}}}


class WikiMountTest(unittest.TestCase):
    def test_mounts_wiki_writable_and_sources_inside_it(self):
        template = wiki_mount.patch(app(), 'jarvis-wiki', 'jarvis-sources', 'LLMWiki')['properties']['template']
        jarvis = template['containers'][0]
        self.assertEqual(jarvis['image'], 'acr/jarvis:abc')
        self.assertEqual(template['scale'], {'minReplicas': 1, 'maxReplicas': 1})
        mounts = {m['volumeName']: m['mountPath'] for m in jarvis['volumeMounts']}
        self.assertEqual(mounts, {'data': '/data', 'obsidian-wiki': '/opt/obsidian-vault',
                                  'obsidian-sources': '/opt/obsidian-vault/sources'})
        volumes = {v['name']: v['storageName'] for v in template['volumes']}
        self.assertEqual(volumes, {'data': 'jarvis-data', 'obsidian-wiki': 'jarvis-wiki', 'obsidian-sources': 'jarvis-sources'})
        env = {e['name']: e['value'] for e in jarvis['env']}
        self.assertEqual(env, {'JMC_BIND': '0.0.0.0', 'OBSIDIAN_VAULT_PATH': '/opt/obsidian-vault', 'OBSIDIAN_VAULT_NAME': 'LLMWiki'})

    def test_running_again_does_not_duplicate(self):
        once = wiki_mount.patch(app(), 'jarvis-wiki', 'jarvis-sources', 'LLMWiki')
        twice = wiki_mount.patch(once, 'jarvis-wiki', 'jarvis-sources')
        jarvis = twice['properties']['template']['containers'][0]
        self.assertEqual(len(jarvis['volumeMounts']), 3)
        self.assertEqual(len(twice['properties']['template']['volumes']), 3)
        self.assertNotIn('OBSIDIAN_VAULT_NAME', [e['name'] for e in jarvis['env']])

    def test_cli_prints_a_yaml_patch(self):
        out = subprocess.run([sys.executable, str(SCRIPT), 'jarvis-wiki', 'jarvis-sources'],
                             input=json.dumps(app()), capture_output=True, text=True, check=True).stdout
        self.assertEqual(json.loads(out)['properties']['template']['volumes'][-1]['storageName'], 'jarvis-sources')

    def test_refuses_an_app_without_containers(self):
        with self.assertRaises(ValueError):
            wiki_mount.patch({'properties': {'template': {}}}, 'a', 'b')


if __name__ == '__main__':
    unittest.main()
