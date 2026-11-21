"""What the built-in API connections (AWS, Google Cloud) share apart from signing in: a tool catalogue (search,
schema, argument checks, calls), the schema helpers its tools are written with, and small parsers for settings and
times. ms_security.py predates this and keeps its own copy.
"""
import datetime
import re

import connections as c


def lines(raw, most, pattern, what):
    """A list setting typed one per line (or with commas): checked, lower-cased where AWS ignores case, deduplicated."""
    if isinstance(raw, str):
        raw = raw.replace(',', '\n').splitlines()
    if not isinstance(raw, list) or len(raw) > most:
        raise c.ConnectionError(f'List up to {most} {what}, one per line.')
    out = []
    for item in raw:
        item = str(item).strip()
        if not item:
            continue
        if not pattern.fullmatch(item):
            raise c.ConnectionError(f'"{item[:80]}" is not a valid {what[:-1] if what.endswith("s") else what}.')
        if item not in out:
            out.append(item)
    return out


def _when(text):
    if not isinstance(text, str) or not text.strip():
        return None
    text = text.strip()
    if len(text) == 10:
        text += 'T00:00:00Z'
    try:
        moment = datetime.datetime.fromisoformat(text.replace('Z', '+00:00'))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=datetime.timezone.utc)


def when(text, what='time'):
    moment = _when(text)
    if not moment:
        raise c.ConnectionError(f'The {what} must be ISO 8601 UTC, for example 2026-11-12T00:00:00Z.')
    return moment


def iso(value):
    """An AWS timestamp (epoch seconds or milliseconds, or ISO text) as ISO 8601 UTC."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        seconds = value / 1000 if value > 1e11 else value
        return datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    return value


# --- tools ---------------------------------------------------------------------------------------------------------

def text(description, **extra):
    return {'type': 'string', 'description': description, **extra}


def top(default, most):
    return {'type': 'integer', 'minimum': 1, 'maximum': most, 'description': f'How many to return (default {default}, at most {most}).'}


def strings(description, pattern, most):
    return {'type': 'array', 'description': description, 'minItems': 1, 'maxItems': most,
            'items': {'type': 'string', 'pattern': pattern}}


def schema(properties, required=()):
    return {'type': 'object', 'properties': properties, 'required': list(required), 'additionalProperties': False}


TIME = r'^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z)?$'
START = text('Only items on or after this time, ISO 8601 UTC, for example 2026-11-12T00:00:00Z.', pattern=TIME)
END = text('Only items before this time, ISO 8601 UTC (default now).', pattern=TIME)
CURSOR = text('The next_cursor from the previous page, to read the next one.', maxLength=4096)
FLAG = {'type': 'boolean'}


class Catalogue:
    """One connection's tools: {name: (kind, description, schema, run)}. kind is read or change."""

    def __init__(self, provider, prefix, label, tools, untrusted, always_review=(), paging=None):
        self.provider, self.prefix, self.label, self.tools = provider, prefix, label, tools
        self.untrusted, self.always = untrusted, frozenset(always_review)
        self.paging_of = paging or {}

    def tool_name(self, slug):
        if not isinstance(slug, str) or not slug.startswith(self.prefix) or slug[len(self.prefix):].lower() not in self.tools:
            raise c.ConnectionError(f'{self.label} has no such action. Search for actions first.')
        return slug[len(self.prefix):].lower()

    def slug_of(self, name):
        return self.prefix + name.upper()

    def is_read(self, name):
        return self.tools[name][0] == 'read'

    def always_review(self, slug):
        try:
            return self.tool_name(slug) in self.always
        except c.ConnectionError:
            return True

    def paging(self, name):
        """(cursor field, (start field, end field)) for counting across pages, or (None, None)."""
        return self.paging_of.get(name, (None, None))

    def check_arguments(self, slug, arguments):
        """The arguments against the tool's schema: required fields, types, enums, lengths, patterns, no extras."""
        rules = self.tools[self.tool_name(slug)][2]
        if not isinstance(arguments, dict):
            raise c.ConnectionError('Arguments must be an object.')
        properties = rules['properties']
        extra = sorted(set(arguments) - set(properties))
        if extra:
            raise c.ConnectionError('Unknown fields: ' + ', '.join(extra) + '.')
        missing = [key for key in rules['required'] if arguments.get(key) in (None, '', [])]
        if missing:
            raise c.ConnectionError('Missing fields: ' + ', '.join(missing) + '.')
        for key, value in arguments.items():
            _check_value(key, properties[key], value)

    def search(self, row, query):
        words = [w for w in re.findall(r'[a-z0-9]+', str(query).lower()) if len(w) > 1]
        ranked = []
        for name, (kind, description, _, _) in self.tools.items():
            haystack = (name.replace('_', ' ') + ' ' + description).lower()
            score = sum(3 if w in name else 1 for w in words if w in haystack)
            if score or not words:
                ranked.append((-score, name, kind, description))
        ranked.sort()
        if not ranked:  # a short catalogue: show all of it rather than nothing
            ranked = [(0, name, kind, description) for name, (kind, description, _, _) in self.tools.items()]
        return {'tools': [{'slug': self.slug_of(name), 'description': description,
                           'kind': 'read' if kind == 'read' else 'change (needs approval)'} for _, name, kind, description in ranked]}

    def schema(self, row, slug):
        return {'slug': slug, 'inputSchema': self.tools[self.tool_name(slug)][2]}

    def call(self, row, slug, arguments):
        """Run one tool. Reads come back labelled as untrusted data; a refusal from AWS raises ToolFailed."""
        name = self.tool_name(slug)
        self.check_arguments(slug, arguments)
        kind, _, _, run = self.tools[name]
        result = run(row, arguments)
        return {'untrusted_data': self.untrusted, 'data': result} if kind == 'read' else result

    def bind(self, module):
        """Expose the catalogue as module functions, the shape connections.py expects of a built-in API connection."""
        for name in ('tool_name', 'slug_of', 'is_read', 'always_review', 'paging', 'check_arguments', 'search',
                     'schema', 'call'):
            module[name] = getattr(self, name)


def _check_value(key, rule, value):
    kind = rule.get('type')
    if kind == 'string':
        if not isinstance(value, str):
            raise c.ConnectionError(f'{key} must be text.')
        if 'enum' in rule and value not in rule['enum']:
            raise c.ConnectionError(f'{key} must be one of: ' + ', '.join(rule['enum']) + '.')
        if len(value) < rule.get('minLength', 0) or len(value) > rule.get('maxLength', 1000):
            raise c.ConnectionError(f'{key} is too short or too long.')
        if 'pattern' in rule and not re.fullmatch(rule['pattern'].strip('^$'), value):
            raise c.ConnectionError(f'{key} is not in the expected format.')
    elif kind == 'integer':
        if isinstance(value, bool) or not isinstance(value, int) or not rule['minimum'] <= value <= rule['maximum']:
            raise c.ConnectionError(f'{key} must be a whole number from {rule["minimum"]} to {rule["maximum"]}.')
    elif kind == 'boolean':
        if not isinstance(value, bool):
            raise c.ConnectionError(f'{key} must be true or false.')
    elif kind == 'array':
        if not isinstance(value, list) or not rule.get('minItems', 0) <= len(value) <= rule.get('maxItems', 50):
            raise c.ConnectionError(f'{key} must be a list of {rule.get("minItems", 0)} to {rule.get("maxItems", 50)} entries.')
        for item in value:
            _check_value(key, {**rule['items'], 'maxLength': rule['items'].get('maxLength', 1000)}, item)
