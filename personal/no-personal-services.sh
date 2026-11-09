#!/bin/sh
# The owner's mail and calendar are SCYLAX's and the ASSISTANT's. This hook is installed in the DEV
# and RESEARCH profiles so that stays true when the model would rather be helpful.
#
# Telling an agent "you do not have access" is not access control. DEV was told exactly that in
# its memory, then went and read the inbox anyway on the next question - it has a terminal and
# it runs as root, so the words were only ever a suggestion. This is the part that actually
# says no.
#
# Wired to pre_tool_call, which can refuse a call before it runs:
#   in  : {"tool_name": "...", "tool_input": {...}, ...} on stdin
#   out : {"decision":"block","reason":"..."} to refuse, nothing at all to allow
#
# Deliberately matched on the RAW payload rather than a parsed command line. There are too many
# ways to spell it - a shell pipeline, a python -c, a file read of the poller's cache, an
# absolute path into another profile's skills - and a denylist of spellings would be a game of
# whack-a-mole. If a tool call so much as mentions these, it does not run here.
#
# Written in sh, not python, because it fires on every tool call in these two profiles: ~3ms
# against ~30ms of interpreter start-up.

# NO OWNER NAME IN THIS FILE, deliberately. It used to be substituted in, which made the script's
# CONTENT depend on the buyer's name - so a re-run that corrected a name rewrote the file, and
# Hermes (which records the script's mtime when it approves a hook) marked the approval stale:
# "script modified since approval", while the installer printed that the lock was verified.
# The block message reads just as clearly without it.
payload=$(cat)

# composio            the CLI itself, and any tool slug routed through it
# personal-services   the skill, wherever it is read from
# GMAIL_/GOOGLECAL    the Composio tool slugs, in case the CLI is reached another way
# comms-cache.json    the dashboard poller's cache - it holds real senders and subjects
# .comp* / /comp*     a shell glob standing in for the CLI's path
# googleapis          Google's mail and calendar APIs called directly
if printf '%s' "$payload" | grep -qiE 'composio|personal-services|GMAIL_[A-Z_]+|GOOGLECALENDAR_[A-Z_]+|comms-cache\.json|[./]comp[*?[]|gmail\.googleapis\.com|googleapis\.com/(gmail|calendar)'; then
  # No apostrophes in the reason: it travels through printf into JSON and back out through a
  # model, and an escaped quote survived none of those trips intact the first time.
  printf '{"decision":"block","reason":"%s"}\n' \
    "The owner has not given this agent access to their mail or calendar. Those belong to SCYLAX and the ASSISTANT. Tell them it is the assistant job and let them route it there - do not try another way round."
  exit 0
fi

exit 0
