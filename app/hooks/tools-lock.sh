#!/bin/sh
# NEXORA's lock on connected tools, wired to Hermes' pre_tool_call hook in EVERY agent's config.yaml.
#
#   in  : the tool call as JSON on stdin
#   out : {"decision":"block","reason":"..."} to refuse, nothing at all to allow
#   arg : the agent's grants file, one line per granted toolkit: "<SLUG_PREFIX> <rw|r>", e.g.
#           GMAIL_ r
#           SLACK_ rw
#           GMAIL_ ra     (changes only with the owner's yes, see below)
#
# Telling an agent "you do not have access" is not access control: every agent has a terminal, and the
# Composio command line is on the same machine. This is the part that actually says no. The script never
# changes (Hermes approves a hook once, and a changed script loses that approval); what each agent may do
# lives in its grants file, which the dashboard rewrites whenever the owner changes access.
#
# Matched on the RAW payload, not a parsed command: there are too many ways to spell a call.
#
# Scylax keeps this copy in its own Hermes home (agent-hooks/tools-lock.sh) and installs it from
# app/hooks/tools-lock.sh; the original in ~/.hermes is never changed. It differs from that original in one
# way: only calls that can reach Composio are checked - a command, code, or a Composio tool itself. A file
# write or Kanban note whose TEXT mentions Composio (an incident report about it, say) was being refused.
payload=$(cat)
grants="$1"
allow="${grants%.grants}.allow"      # written by the dashboard while an approved draft is carried out

tool=$(printf '%s' "$payload" | grep -oE '"tool_name"[[:space:]]*:[[:space:]]*"[^"]*"' | head -n 1 \
       | sed 's/.*"\([^"]*\)"$/\1/' | tr '[:upper:]' '[:lower:]')
case "$tool" in
  ''|*terminal*|*shell*|*execute*|*command*|*bash*|*code*|*process*|*composio*) ;;   # unknown: keep checking
  *) exit 0 ;;
esac

# Not about Composio at all: allow.
printf '%s' "$payload" | grep -qi 'composio' || exit 0

block() {
  # No apostrophes in the reason: it travels through printf into JSON and back out through a model.
  printf '{"decision":"block","reason":"%s"}\n' "$1"
  exit 0
}

# Signing in, linking accounts and removing connections are the owner's job, done in the dashboard.
if printf '%s' "$payload" | grep -qiE 'composio[^"]*[[:space:]](login|logout|link|connections[[:space:]]+(remove|delete)|upgrade)'; then
  block "Connecting and removing accounts is done by the owner in the dashboard Integrations tab. Ask the owner to do it there."
fi

if [ ! -s "$grants" ]; then
  block "The owner has not given this agent any connected tools. Tell the owner which tool you need, and they can grant it in the dashboard Integrations tab."
fi

# Every tool slug named in this call must belong to a granted toolkit, and a read-only grant only
# allows reading. A slug from a toolkit that is not listed is refused, so a new tool is refused too.
slugs=$(printf '%s' "$payload" | grep -oE '\b[A-Z][A-Z0-9]*_[A-Z0-9_]{3,}\b' | sort -u)
for s in $slugs; do
  allowed=""; held=""
  while read -r prefix mode; do
    [ -n "$prefix" ] || continue
    case "$s" in
      "$prefix"*)
        if [ "$mode" = "rw" ]; then allowed=1
        else
          case "$s" in
            *_FETCH*|*_GET*|*_LIST*|*_SEARCH*|*_READ*|*_FIND*|*_RETRIEVE*|*_QUERY*) allowed=1 ;;
            *) if [ "$mode" = "ra" ]; then
                 # a change that needs the owner's yes: allowed only while an approved draft is carried out
                 until=$(cat "$allow" 2>/dev/null)
                 if [ -n "$until" ] && [ "$until" -gt "$(date +%s)" ] 2>/dev/null; then allowed=1; else held=1; fi
               fi ;;
          esac
        fi ;;
    esac
  done < "$grants"
  case "$s" in COMPOSIO_*) allowed=1 ;; esac
  if [ -z "$allowed" ] && [ -n "$held" ]; then
    block "$s changes something, and the owner wants to approve that first. Put your draft in the owner Approval Inbox with your owner-approval skill and stop; you will be asked to carry it out once the owner approves."
  fi
  [ -n "$allowed" ] || block "$s is not something the owner allowed this agent to do. Tell the owner what you wanted to do and let them decide; do not try another way."
done
exit 0
