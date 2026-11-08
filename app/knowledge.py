"""Owner view of the Obsidian vault: notes, the [[link]] graph, search and reading.

Read-only. The vault is the one chosen for the Obsidian connection (data/connections.json), or the
Azure Files share named by OBSIDIAN_VAULT_PATH in the cloud,
so this page and the agents always look at the same folder. Nothing here writes to the vault.

Routes (GET):
  /api/knowledge         every note plus the undirected link graph between them
  /api/knowledge/note    ?path=relative/note.md  -> text, outgoing links, backlinks
  /api/knowledge/search  ?q=words                -> ranked notes with a short excerpt
  /api/knowledge/recent  ?limit=5                -> most recently changed notes (Home)
"""
import os
import posixpath
import re
import threading
import time
import urllib.parse
from pathlib import Path, PurePosixPath

import connections

MAX_NOTES = 5000
MAX_SCAN_BYTES = 1024 * 1024        # larger notes still appear, their links are not read
MAX_READ_BYTES = 1024 * 1024
MAX_RESULTS = 50
MAX_MISSING = 500
CACHE_SECONDS = 3
ATTACHMENTS = {'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'avif', 'pdf', 'canvas', 'base',
               'mp3', 'wav', 'm4a', 'ogg', 'flac', 'mp4', 'mov', 'webm', 'mkv', 'excalidraw',
               'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'csv', 'zip', 'txt', 'json', 'html'}

FENCE = re.compile(r'^(`{3,}|~{3,})[^\n]*\n.*?^\1[^\n]*$', re.M | re.S)
INLINE_CODE = re.compile(r'`[^`\n]*`')
WIKI = re.compile(r'!?\[\[([^\[\]\n]+?)\]\]')
MDLINK = re.compile(r'\[[^\]\n]*\]\(<?([^)<>\s]+?\.md)(?:#[^)<>\s]*)?>?(?:\s+"[^"]*")?\)', re.I)
FRONT = re.compile(r'\A---\r?\n.*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|\Z)', re.S)
H1 = re.compile(r'^#\s+(.+?)\s*#*\s*$', re.M)


class KnowledgeError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


_lock = threading.RLock()
_cache = {'key': None, 'root': None, 'at': 0.0, 'index': None}


def clear_cache():
    with _lock:
        _cache.update(key=None, root=None, at=0.0, index=None)


def vault():
    """The connected vault's resolved root, or a KnowledgeError the page can show."""
    try:
        row = connections.load().get('obsidian') or {}
    except connections.ConnectionError as exc:
        raise KnowledgeError(500, str(exc)) from None
    raw = '' if row.get('removed') else row.get('vault') or ''
    if not isinstance(raw, str) or not raw:
        raise KnowledgeError(404, 'No Obsidian vault is connected. Choose one in Settings, under Connections.')
    chosen = Path(raw)
    if not chosen.is_absolute() or chosen.is_symlink():
        raise KnowledgeError(409, 'The vault folder is now a link. Choose it again in Connections.')
    root = chosen.resolve()
    if not root.is_dir() or not (root / '.obsidian').is_dir():
        raise KnowledgeError(404, 'The connected vault is unavailable.')
    return root


def _walk(root):
    """Visible, non-linked Markdown files as (relative path, mtime_ns, size)."""
    files, truncated = [], False
    for folder, dirs, names in os.walk(root, followlinks=False):
        base = Path(folder)
        dirs[:] = sorted(d for d in dirs if not d.startswith('.') and not (base / d).is_symlink())
        for name in sorted(names):
            if name.startswith('.') or not name.lower().endswith('.md'):
                continue
            path = base / name
            if path.is_symlink():
                continue
            try:
                st = path.stat()
            except OSError:
                continue
            if len(files) >= MAX_NOTES:
                truncated = True
                break
            files.append((path.relative_to(root).as_posix(), st.st_mtime_ns, st.st_size))
        if truncated:
            break
    return files, truncated


def _split(text):
    m = FRONT.match(text)
    return (m.group(0), text[m.end():]) if m else ('', text)


def _title(body, stem):
    m = H1.search(body)
    return m.group(1).strip()[:200] if m else stem


def _targets(body):
    """Link targets in a note body, ignoring anything inside code."""
    clean = INLINE_CODE.sub('', FENCE.sub('', body))
    for m in WIKI.finditer(clean):
        target = re.split(r'[|#^]', m.group(1), maxsplit=1)[0].strip()
        if target:
            yield 'wiki', target
    for m in MDLINK.finditer(clean):
        href = urllib.parse.unquote(m.group(1))
        if '://' not in href and not href.startswith('mailto:'):
            yield 'md', href


class _Resolver:
    """Obsidian's rules: a path wins, then the closest note with that file name."""

    def __init__(self, paths):
        self.exact = {p[:-3].lower(): p for p in paths}
        self.by_name = {}
        for p in paths:
            self.by_name.setdefault(PurePosixPath(p[:-3].lower()).name, []).append(p)

    def __call__(self, kind, target, source):
        """(resolved path or None, name for a missing note or None for an attachment)."""
        t = target.replace('\\', '/').strip()
        if t.lower().endswith('.md'):
            t = t[:-3]
        elif PurePosixPath(t).suffix[1:].lower() in ATTACHMENTS:
            return None, None
        if not t:
            return None, None
        here = posixpath.dirname(source)
        tries = []
        if kind == 'md' or '/' in t:
            from_root = posixpath.normpath(t.lstrip('/'))
            from_here = posixpath.normpath(posixpath.join(here, t))
            if t.startswith('/'):
                tries = [from_root]
            elif kind == 'md':      # Markdown links are relative to the note that holds them
                tries = [from_here, from_root]
            else:                   # wiki paths are vault-relative first
                tries = [from_root, from_here]
            tries = [p for p in tries if not p.startswith('..')]
        for candidate in tries:
            hit = self.exact.get(candidate.lower())
            if hit:
                return hit, None
        if kind == 'wiki':
            options = self.by_name.get(PurePosixPath(t.lower()).name, [])
            if '/' in t:
                suffix = '/' + t.lower().lstrip('/')
                options = [p for p in options if ('/' + p[:-3].lower()).endswith(suffix)]
            if options:
                return min(options, key=lambda p: (posixpath.dirname(p) != here, p.count('/'), len(p), p)), None
        return None, PurePosixPath(t).name


def _read_text(path, limit):
    with path.open('rb') as f:
        data = f.read(limit + 1)
    return data[:limit].decode('utf-8', errors='replace'), len(data) > limit


def _index():
    root = vault()
    with _lock:
        now = time.monotonic()
        if _cache['index'] is not None and _cache['root'] == root and now - _cache['at'] < CACHE_SECONDS:
            return _cache['index']
        files, truncated = _walk(root)
        key = (str(root), tuple(files), truncated)
        if _cache['index'] is not None and _cache['key'] == key:
            _cache['at'] = now
            return _cache['index']
        resolve = _Resolver([f[0] for f in files])
        notes, pos = [], {}
        for rel, mtime_ns, size in files:
            pos[rel] = len(notes)
            stem = PurePosixPath(rel).stem
            notes.append({'path': rel, 'name': stem, 'title': stem,
                          'folder': rel.split('/', 1)[0] if '/' in rel else '',
                          'mtime': mtime_ns / 1e9, 'size': size})
        out = [set() for _ in notes]
        back = [set() for _ in notes]
        missing_out = [set() for _ in notes]
        missing = {}
        for i, note in enumerate(notes):
            if note['size'] > MAX_SCAN_BYTES:
                continue
            try:
                text, _ = _read_text(root / note['path'], MAX_SCAN_BYTES)
            except OSError:
                continue
            _, body = _split(text)
            note['title'] = _title(body, note['name'])
            for kind, target in _targets(body):
                hit, gone = resolve(kind, target, note['path'])
                if hit is not None:
                    j = pos[hit]
                    if j != i:
                        out[i].add(j)
                        back[j].add(i)
                elif gone:
                    missing_out[i].add(gone)
                    entry = missing.setdefault(gone.lower(), {'name': gone, 'sources': set()})
                    entry['sources'].add(i)
        index = {'root': root, 'notes': notes, 'pos': pos, 'out': out, 'back': back,
                 'missing_out': missing_out, 'missing': missing, 'truncated': truncated}
        _cache.update(key=key, root=root, at=now, index=index)
        return index


def _obsidian_url(root, rel):
    return 'obsidian://open?' + urllib.parse.urlencode(
        {'vault': connections.vault_name(root), 'file': rel[:-3] if rel.lower().endswith('.md') else rel},
        quote_via=urllib.parse.quote)


def graph():
    idx = _index()
    notes = idx['notes']
    edges = sorted({(min(i, j), max(i, j)) for i, targets in enumerate(idx['out']) for j in targets})
    missing = sorted(idx['missing'].values(), key=lambda m: (-len(m['sources']), m['name'].lower()))
    return {
        'vault': {'name': connections.vault_name(idx['root'])},
        'notes': [{**n, 'links': len(idx['out'][i]), 'backlinks': len(idx['back'][i])}
                  for i, n in enumerate(notes)],
        'edges': [list(e) for e in edges],
        'missing': [{'name': m['name'], 'sources': sorted(m['sources'])} for m in missing[:MAX_MISSING]],
        'stats': {'notes': len(notes), 'links': len(edges), 'missing': len(missing)},
        'truncated': idx['truncated'],
    }


def recent(limit=5):
    """The newest notes by modification time; empty notes (fresh daily stubs) are skipped."""
    try:
        limit = max(1, min(int(limit), 20))
    except (TypeError, ValueError):
        limit = 5
    idx = _index()
    rows = sorted((n for n in idx['notes'] if n['size'] > 0), key=lambda n: -n['mtime'])[:limit]
    return {
        'vault': {'name': connections.vault_name(idx['root'])},
        'notes': [{'path': n['path'], 'title': n['title'], 'folder': n['folder'], 'mtime': n['mtime']}
                  for n in rows],
    }


def _safe_note(root, rel):
    if (not isinstance(rel, str) or not rel or len(rel) > 1000 or '\\' in rel or '\x00' in rel
            or rel.startswith('/') or not rel.lower().endswith('.md')):
        raise KnowledgeError(400, 'Choose a relative Markdown note path.')
    parts = rel.split('/')
    if any(not p or p in ('.', '..') or p.startswith('.') for p in parts):
        raise KnowledgeError(400, 'Choose a relative Markdown note path.')
    current = root
    for part in parts:
        current = current / part
        if current.is_symlink():
            raise KnowledgeError(404, 'Note not found in the vault.')
    target = current.resolve()
    if root not in target.parents or not target.is_file():
        raise KnowledgeError(404, 'Note not found in the vault.')
    return target


def note(rel):
    idx = _index()
    root = idx['root']
    path = _safe_note(root, rel)
    try:
        text, cut = _read_text(path, MAX_READ_BYTES)
        st = path.stat()
    except OSError:
        raise KnowledgeError(404, 'Note not found in the vault.') from None
    front, body = _split(text)
    i = idx['pos'].get(rel)
    by_name = lambda ids: sorted((idx['notes'][j]['path'] for j in ids), key=str.lower)
    return {
        'path': rel, 'name': PurePosixPath(rel).stem, 'title': _title(body, PurePosixPath(rel).stem),
        'folder': rel.split('/', 1)[0] if '/' in rel else '',
        'text': text, 'frontmatter': front, 'truncated': cut,
        'mtime': st.st_mtime, 'size': st.st_size,
        'outgoing': by_name(idx['out'][i]) if i is not None else [],
        'backlinks': by_name(idx['back'][i]) if i is not None else [],
        'missing': sorted(idx['missing_out'][i], key=str.lower) if i is not None else [],
        'obsidian_url': _obsidian_url(root, rel),
    }


def _plain(text):
    """Markdown reduced to readable text for an excerpt."""
    text = WIKI.sub(lambda m: m.group(1).split('|', 1)[-1].split('#', 1)[0], text)
    text = re.sub(r'!?\[([^\]\n]*)\]\([^)\n]*\)', r'\1', text)
    text = re.sub(r'^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)', '', text, flags=re.M)
    return re.sub(r'(\*\*|__|`+|~~)', '', text)


def _excerpt(text, terms):
    flat = re.sub(r'\s+', ' ', _plain(text))
    low = flat.lower()
    at = min((low.find(t) for t in terms if low.find(t) >= 0), default=0)
    start = max(0, at - 70)
    snippet = flat[start:start + 220].strip()
    return ('…' if start else '') + snippet + ('…' if start + 220 < len(flat) else '')


def search(query):
    if not isinstance(query, str) or len(query) > 200:
        raise KnowledgeError(400, 'Search text must be under 200 characters.')
    terms = [t for t in query.lower().split() if t][:8]
    if not terms:
        return {'query': query, 'results': [], 'truncated': False}
    idx = _index()
    root = idx['root']
    results = []
    for note_row in idx['notes']:
        if note_row['size'] > MAX_SCAN_BYTES:
            continue
        try:
            text, _ = _read_text(root / note_row['path'], MAX_SCAN_BYTES)
        except OSError:
            continue
        name = (note_row['path'] + ' ' + note_row['title']).lower()
        body = text.lower()
        if not all(t in name or t in body for t in terms):
            continue
        score = sum(10 * (t in name) + min(body.count(t), 20) for t in terms)
        results.append((score, note_row['mtime'], note_row, text))
    results.sort(key=lambda r: (-r[0], -r[1]))
    return {
        'query': query,
        'results': [{'path': n['path'], 'name': n['name'], 'title': n['title'], 'folder': n['folder'],
                     'excerpt': _excerpt(_split(text)[1], terms)} for _, _, n, text in results[:MAX_RESULTS]],
        'truncated': len(results) > MAX_RESULTS,
    }


def handle(req, method, path):
    try:
        if method != 'GET':
            raise KnowledgeError(405, 'The knowledge vault is read-only here.')
        query = {k: v[0] for k, v in req._query().items()}
        if path == '/api/knowledge':
            data = graph()
        elif path == '/api/knowledge/note':
            data = note(query.get('path', ''))
        elif path == '/api/knowledge/search':
            data = search(query.get('q', ''))
        elif path == '/api/knowledge/recent':
            data = recent(query.get('limit', 5))
        else:
            raise KnowledgeError(404, 'Unknown knowledge route')
        req._send(200, data)
    except KnowledgeError as exc:
        req._send(exc.status, {'error': str(exc)})
