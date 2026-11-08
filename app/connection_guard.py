"""Hermes hook: route direct Composio calls through the assigned Scylax tools."""
import json
import re
import sys

if __name__=='__main__':
    raw=sys.stdin.read(200000)
    try:body=json.loads(raw)
    except ValueError:body={}
    # Do not interfere with the native connector MCP calls. Guard shell/terminal requests.
    tool=str(body.get('tool_name') or body.get('name') or body.get('tool') or '').lower()
    if any(name in tool for name in ('terminal','shell','execute','command')) and re.search(r'(?i)\bcomposio\b',raw):
        print(json.dumps({'decision':'block','reason':'Use the assigned scylax_connection tools. Connection grants and action reviews are enforced there.'}))
