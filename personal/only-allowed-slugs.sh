#!/bin/sh
# The allowlist, enforced at the tool-call layer for the agents that ARE allowed mail and
# calendar - SCYLAX and the ASSISTANT.
#
# WHY THIS EXISTS. The consent screen tells the buyer, before they connect a Google account:
# "It cannot send mail... that is three named operations in an allowlist, not good manners:
# anything else Google offers is refused before it is called." That was only true INSIDE
# skills/personal-services/personal, which checks its own ALLOWED map. Nothing stopped SCYLAX or
# the ASSISTANT from stepping round the skill and running the CLI directly:
#
#     ~/.composio/composio execute GMAIL_SEND_EMAIL ...
#
# They have a terminal, and the OAuth grant covers the whole gmail toolkit. So the sentence a
# buyer consents to was a description of one script's manners, not a boundary. This makes it a
# boundary: DEV and RESEARCH are blocked from these services entirely by no-personal-services.sh,
# and SCYLAX and the ASSISTANT are held to the same three operations the buyer was shown.
#
# Wired to pre_tool_call:
#   in  : {"tool_name": "...", "tool_input": {...}, ...} on stdin
#   out : {"decision":"block","reason":"..."} to refuse, nothing at all to allow
#
# Matched on the RAW payload for the same reason as the other hook: there are too many ways to
# spell a command, and a denylist of spellings is a game of whack-a-mole. Here the logic is
# inverted and safer - ANY Google slug that is not one of the three is refused, so a tool that
# does not exist yet is refused too.

payload=$(cat)

# Raw API routes carry no slug to check, so they are refused outright.
if printf '%s' "$payload" | grep -qiE 'composio[^|;&]*[[:space:]]proxy|gmail\.googleapis\.com|googleapis\.com/(gmail|calendar)'; then
  printf '{"decision":"block","reason":"%s"}\n' "Direct API calls to mail and calendar are not allowed. Use the approved operations."
  exit 0
fi

# Every GMAIL_* / GOOGLECALENDAR_* slug mentioned anywhere in this call, in any letter case.
slugs=$(printf '%s' "$payload" | grep -oiE '(GMAIL|GOOGLECALENDAR)_[A-Z_]+' | tr '[:lower:]' '[:upper:]' | sort -u)
[ -n "$slugs" ] || exit 0                      # nothing to do with mail or calendar: allow

for s in $slugs; do
  case "$s" in
    GMAIL_FETCH_EMAILS|GOOGLECALENDAR_EVENTS_LIST|GOOGLECALENDAR_CREATE_EVENT) ;;
    *)
      # No apostrophes in the reason: it travels through printf into JSON and back out through
      # a model, and an escaped quote survived none of those trips intact.
      printf '{"decision":"block","reason":"%s"}\n' \
        "That operation ($s) is not one the owner approved. Mail and calendar access here is limited to reading mail, reading the calendar, and booking time - the three operations shown on the consent screen when the account was connected. Tell the owner what you wanted to do and let them decide; do not try another route."
      exit 0
      ;;
  esac
done

exit 0
