"""Turn off Hermes' overnight conversation reset in config.yaml (Accordo Pro, 2026-10-19).

Adds `session_reset: mode: none` when there is no session_reset rule, or repairs the empty `mode:` that
`hermes config set session_reset.mode none` writes on Hermes 0.22 (read as the default, the nightly reset).
An owner's own rule is left alone. Edits the text, so comments and layout stay. Prints "set" when it changed.
    python3 session_reset.py <HERMES_HOME>/config.yaml
"""
import re, sys
p = sys.argv[1]
try:
    t = open(p, encoding="utf-8").read()
except OSError:
    sys.exit()
m = re.search(r"(?m)^session_reset:[ \t]*\n((?:[ \t]+.*\n?)*)", t)
if not m:
    t = t.rstrip("\n") + "\n\nsession_reset:\n  mode: none\n"
elif re.search(r"(?m)^[ \t]+mode:[ \t]*(null|~)?[ \t]*$", m.group(1)):
    body = re.sub(r"(?m)^([ \t]+)mode:[ \t]*(null|~)?[ \t]*$", r"\1mode: none", m.group(1), count=1)
    t = t[:m.start(1)] + body + t[m.end(1):]
else:
    sys.exit()
open(p, "w", encoding="utf-8").write(t)
print("set")
