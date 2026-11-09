"""Hermes hook: keep agents on their assigned Scylax tools instead of calling Composio or Google directly.

This reads the text of a tool call, so a determined agent with a shell could still disguise a command. It closes
the ordinary routes and the obvious disguises. The access rules themselves are enforced by the Scylax tools.
"""
import sys
sys.dont_write_bytecode = True  # first, so nothing below is cached inside the signed bundle
import json
import re

REASON = 'Use the assigned scylax_connection or jobs_manager tools. Grants and owner reviews are enforced there.'
# Composio by name or by a shell glob for its path, and Google's mail and calendar APIs called directly.
DIRECT_ACCESS = re.compile(r'(?i)composio|[./]comp[*?\[]|gmail\.googleapis\.com|googleapis\.com/(?:gmail|calendar)')
# Files no tool should open: Composio's saved logins, and the cached mail and calendar contents.
PRIVATE_FILES = re.compile(r'(?i)\.composio/|comms-cache[^/\s"]*\.json')
# Jobs Manager's API and database: its jobs_manager tools are the way in, because changes wait for the owner there.
JOBS_DIRECT = re.compile(r'(?i)(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]):8979\b|https?://[^\s"\']*/api/jobsmgr/|\bjobsmgr_local\b')
RUNS_COMMANDS = ('terminal', 'shell', 'execute', 'command', 'bash', 'code', 'process')


def refused(raw):
    """True when this tool call must not run."""
    try:
        body = json.loads(raw)
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    tool = str(body.get('tool_name') or body.get('name') or body.get('tool') or '').lower()
    if 'scylax_connection' in tool or 'scylax-connections' in tool:
        return False
    text = json.dumps(body['tool_input']) if 'tool_input' in body else raw
    if PRIVATE_FILES.search(text):
        return True
    return any(name in tool for name in RUNS_COMMANDS) and bool(DIRECT_ACCESS.search(text) or JOBS_DIRECT.search(text))


if __name__ == '__main__':
    if refused(sys.stdin.read(200000)):
        print(json.dumps({'decision': 'block', 'reason': REASON}))
