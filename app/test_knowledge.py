"""Run with python3 -m unittest test_knowledge; uses a throwaway vault, never the real one."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import knowledge as k


class KnowledgeTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / 'Vault'
        (self.root / '.obsidian').mkdir(parents=True)
        self.write('index.md', '# Home\nSee [[Alpha]], [[projects/Beta|the beta]], [[Alpha#Part]] and [[Ghost]].\n'
                               '![[diagram.png]] [[report.docx]]\n```\n[[InCode]]\n```\nAnd `[[Inline]]`.')
        self.write('notes/Alpha.md', '---\ntags: [x]\n---\n# Alpha note\nBack to [[index]]. [rel](../projects/Beta.md)')
        self.write('projects/Beta.md', 'No title heading, mentions zebra twice: zebra.')
        self.write('archive/Alpha.md', 'An older Alpha, further from the root.')
        self.write('.hidden/Secret.md', 'secret [[index]]')
        outside = Path(self.temp.name) / 'outside.md'
        outside.write_text('outside')
        os.symlink(outside, self.root / 'linked.md')
        self.settings = {'obsidian': {'vault': str(self.root), 'agents': []}}
        p = patch('connections.load', side_effect=lambda: self.settings)
        p.start()
        self.addCleanup(p.stop)
        k.clear_cache()
        self.addCleanup(k.clear_cache)

    def write(self, rel, text):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def edges(self, g):
        paths = [n['path'] for n in g['notes']]
        return {tuple(sorted((paths[a], paths[b]))) for a, b in g['edges']}

    def test_graph_resolves_links_like_obsidian(self):
        g = k.graph()
        paths = {n['path'] for n in g['notes']}
        self.assertEqual(paths, {'index.md', 'notes/Alpha.md', 'projects/Beta.md', 'archive/Alpha.md'})
        edges = self.edges(g)
        # [[Alpha]] from the root: both are one folder deep, so the shorter path wins
        self.assertIn(('index.md', 'notes/Alpha.md'), edges)
        self.assertNotIn(('archive/Alpha.md', 'index.md'), edges)
        self.assertIn(('index.md', 'projects/Beta.md'), edges)
        self.assertIn(('notes/Alpha.md', 'projects/Beta.md'), edges)        # relative Markdown link
        self.assertEqual([m['name'] for m in g['missing']], ['Ghost'])      # code and attachments ignored
        self.assertEqual(g['vault'], {'name': 'Vault'})
        title = {n['path']: n['title'] for n in g['notes']}
        self.assertEqual(title['notes/Alpha.md'], 'Alpha note')
        self.assertEqual(title['projects/Beta.md'], 'Beta')

    def test_closest_name_wins_inside_a_folder(self):
        self.write('notes/Gamma.md', '[[Alpha]]')
        k.clear_cache()
        self.assertIn(('notes/Alpha.md', 'notes/Gamma.md'), self.edges(k.graph()))

    def test_note_has_backlinks_and_obsidian_link(self):
        n = k.note('notes/Alpha.md')
        self.assertEqual(n['title'], 'Alpha note')
        self.assertTrue(n['frontmatter'].startswith('---'))
        self.assertEqual(n['outgoing'], ['index.md', 'projects/Beta.md'])
        self.assertEqual(n['backlinks'], ['index.md'])
        self.assertEqual(n['obsidian_url'], 'obsidian://open?vault=Vault&file=notes%2FAlpha')
        self.assertEqual(k.note('index.md')['missing'], ['Ghost'])

    def test_unsafe_paths_are_refused(self):
        for bad in ('../outside.md', '/etc/passwd.md', '.hidden/Secret.md', 'linked.md', 'notes/../index.md',
                    'notes\\Alpha.md', 'index.txt', '', 'missing.md'):
            with self.subTest(bad=bad), self.assertRaises(k.KnowledgeError):
                k.note(bad)

    def test_search_ranks_and_excerpts(self):
        r = k.search('zebra')
        self.assertEqual([x['path'] for x in r['results']], ['projects/Beta.md'])
        self.assertIn('zebra', r['results'][0]['excerpt'])
        self.assertEqual(k.search('   ')['results'], [])
        self.assertEqual(k.search('alpha older')['results'][0]['path'], 'archive/Alpha.md')
        with self.assertRaises(k.KnowledgeError):
            k.search('x' * 201)

    def test_no_vault_or_removed_vault(self):
        self.settings = {}
        with self.assertRaises(k.KnowledgeError) as ctx:
            k.graph()
        self.assertEqual(ctx.exception.status, 404)
        self.settings = {'obsidian': {'vault': str(self.root), 'removed': True}}
        with self.assertRaises(k.KnowledgeError):
            k.graph()
        self.settings = {'obsidian': {'vault': str(self.root.parent)}}   # no .obsidian folder
        with self.assertRaises(k.KnowledgeError):
            k.graph()

    def test_recent_lists_newest_non_empty_notes(self):
        import os
        self.write('daily/2026-11-07.md', '')                       # empty stub is skipped
        self.write('wiki/Fresh.md', '# Fresh page\n')
        os.utime(self.root / 'wiki/Fresh.md', (2_000_000_000, 2_000_000_000))
        os.utime(self.root / 'daily/2026-11-07.md', (2_100_000_000, 2_100_000_000))
        k.clear_cache()
        r = k.recent(2)
        self.assertEqual(r['notes'][0], {'path': 'wiki/Fresh.md', 'title': 'Fresh page',
                                         'folder': 'wiki', 'mtime': 2_000_000_000})
        self.assertEqual(len(r['notes']), 2)
        self.assertNotIn('daily/2026-11-07.md', [n['path'] for n in r['notes']])
        self.assertEqual(len(k.recent('nonsense')['notes']), 5)

    def test_handler_is_read_only(self):
        class Request:
            def __init__(self, query=''):
                self.path = '/x?' + query
            def _query(self):
                import urllib.parse
                return urllib.parse.parse_qs(self.path.split('?', 1)[1])
            def _send(self, status, data):
                self.status, self.data = status, data
        req = Request()
        k.handle(req, 'POST', '/api/knowledge')
        self.assertEqual(req.status, 405)
        req = Request('path=notes%2FAlpha.md')
        k.handle(req, 'GET', '/api/knowledge/note')
        self.assertEqual((req.status, req.data['title']), (200, 'Alpha note'))
        req = Request('path=..%2Foutside.md')
        k.handle(req, 'GET', '/api/knowledge/note')
        self.assertEqual(req.status, 400)


if __name__ == '__main__':
    unittest.main()
