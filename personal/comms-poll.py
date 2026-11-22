#!/usr/bin/env python3
"""Poll configured calendar sources and Gmail through Composio for the dashboard.

WHY A POLLER AND A CACHE, not a call from /api/state:
  - the dashboard refreshes every 3 seconds; calling Composio per request would be slow,
    would hammer rate limits, and would burn the monthly tool-call allowance
  - Gmail and Google Calendar have separate read-only schedules, only between
    07:00 and 23:00 local
  - the poller is a plain script, NOT an agent, so the response size costs zero model
    tokens. That matters: a verbose unread fetch returned 423 KB for 7 messages

READ-ONLY BY DESIGN. Only these tools are ever called:
    GMAIL_FETCH_EMAILS            (verbose:false, so message BODIES are never fetched)
    GOOGLECALENDAR_EVENTS_LIST    (primary calendar only)
    ZOHO_CALENDAR_LIST_CALENDARS  (resolve the selected primary calendar)
    ZOHO_CALENDAR_LIST_EVENTS     (seven-day window, recurring instances)
Nothing here can send, label, delete or create. Do not add a write tool to this file.

Usage:  comms-poll.py [--force]      (--force refreshes both sources immediately)
Writes: comms-cache.json next to this script. Never raises into the caller: on failure it
        records the error in the cache so the dashboard can show "unavailable" honestly
        instead of a stale number pretending to be current.
"""
import html
import hashlib
import json
import os
import re
import subprocess
import sys
import uuid
import fcntl
import shutil
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from pathlib import Path
from urllib.parse import urlparse

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'app'))
from comms_sources import calendar_provider as configured_calendar_provider
DATA_DIR = Path(os.environ["JMC_DATA_DIR"]) if os.environ.get("JMC_DATA_DIR") else HERE.parent / "app" / "data"
# The packaged app's bundle is sealed, so its state goes to the data folder, never beside this script.
STATE_DIR = DATA_DIR / "personal" if os.environ.get("MPA_RUNTIME") == "packaged" or os.environ.get('MPA_STAGING_RUNTIME')=='1' else HERE
STATE_DIR.mkdir(parents=True, exist_ok=True)
CACHE = STATE_DIR / "comms-cache.json"
REFRESH = STATE_DIR / "comms-refresh.json"
LOCKFILE = STATE_DIR / "comms-poll.lock"
CONNECTIONS = DATA_DIR / "connections.json"
def find_composio():
    for candidate in [
        shutil.which("composio"),
        "/usr/local/bin/composio",
        Path.home() / ".local" / "bin" / "composio",
        Path.home() / ".composio" / "composio",
        "/root/.composio/composio",
    ]:
        if candidate:
            try:
                p = Path(candidate)
                if p.is_file():
                    return p
            except OSError:
                pass
    return Path.home() / ".composio" / "composio"

COMPOSIO = find_composio()

MAIL_INTERVAL_MIN = 5
CALENDAR_INTERVAL_MIN = 10
ACTIVE_HOURS = (7, 23)         # local hours during which polling is allowed
CALL_TIMEOUT = 90              # seconds per CLI call
MAIL_QUERY = "is:unread in:inbox"   # inbox only, no promos/social
MAIL_DETAIL = 12                    # how many unread to keep sender/subject for
MAIL_PAGE = 100                     # per request while counting
MAIL_MAX_PAGES = 5                  # 500 counted, then say "500+" rather than guess
_YMD = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _bounded(value, limit, fallback=""):
    """Return bounded text from an untrusted provider value."""
    if not isinstance(value, str):
        return fallback
    return clean_text(value)[:limit] or fallback


def _safe_url(value):
    """Only surface browser-safe provider links; never accept script/data schemes."""
    if not isinstance(value, str) or len(value) > 2048:
        return ""
    try:
        parsed = urlparse(value)
    except ValueError:
        return ""
    return value if parsed.scheme in {"http", "https"} and parsed.netloc else ""


def _valid_ymd(value):
    if not isinstance(value, str) or not _YMD.fullmatch(value):
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        return None


def _valid_datetime(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else None


def normalise_event(raw, calendar, display_timezone):
    """Validate one provider event and return the stable cache representation.

    All-day values intentionally remain calendar dates. Converting them to UTC
    timestamps shifts their visible day for users west or east of Greenwich.
    """
    if not isinstance(raw, dict) or raw.get("status") == "cancelled":
        return None
    calendar = calendar if isinstance(calendar, dict) else {}
    calendar_id = _bounded(calendar.get("id"), 256, "primary")
    calendar_name = _bounded(calendar.get("name"), 120, calendar_id)
    start_obj = raw.get("start") if isinstance(raw.get("start"), dict) else {}
    end_obj = raw.get("end") if isinstance(raw.get("end"), dict) else {}
    all_day = bool(start_obj.get("date") and not start_obj.get("dateTime"))

    if all_day:
        start_date = _valid_ymd(start_obj.get("date"))
        if start_date is None:
            return None
        end_date = _valid_ymd(end_obj.get("date"))
        if end_date is None or end_date <= start_date:
            return None
        start, end = start_date.isoformat(), end_date.isoformat()
    else:
        start_raw = start_obj.get("dateTime")
        if _valid_datetime(start_raw) is None:
            return None
        end_raw = end_obj.get("dateTime")
        start = start_raw
        end_time = _valid_datetime(end_raw)
        if end_time is None or end_time <= _valid_datetime(start_raw):
            return None
        end = end_raw

    provider_id = _bounded(raw.get("id"), 512)
    if not provider_id:
        seed = "\x1f".join((calendar_id, start, _bounded(raw.get("summary"), 240)))
        provider_id = "legacy-" + hashlib.sha256(seed.encode("utf-8")).hexdigest()[:20]

    join_url = _safe_url(raw.get("hangoutLink"))
    conference = raw.get("conferenceData")
    if not join_url and isinstance(conference, dict):
        for entry in conference.get("entryPoints") or []:
            if isinstance(entry, dict) and entry.get("entryPointType") == "video":
                join_url = _safe_url(entry.get("uri"))
                if join_url:
                    break

    return {
        "id": provider_id,
        "uid": f"{calendar_id}:{provider_id}",
        "calendar_id": calendar_id,
        "calendar_name": calendar_name,
        "summary": _bounded(raw.get("summary"), 240, "(no title)"),
        "start": start,
        "end": end,
        # `at` remains during the schema transition for older dashboard code.
        "at": start,
        "all_day": all_day,
        "timezone": _bounded(display_timezone, 80),
        "location": _bounded(raw.get("location"), 300),
        "description": _bounded(raw.get("description"), 1200),
        "event_url": _safe_url(raw.get("htmlLink")),
        "join_url": join_url,
    }


def normalise_events(rows, calendar, display_timezone):
    if not isinstance(rows, list):
        return []
    result = []
    for row in rows:
        event = normalise_event(row, calendar, display_timezone)
        if event is not None:
            result.append(event)
    return result


def merge_source(previous, result, attempted_at, account_id, selection_revision=None):
    """Merge a source attempt without presenting incompatible or stale identity data."""
    previous = previous if isinstance(previous, dict) else {}
    result = result if isinstance(result, dict) else {"connected": False,
                                                       "error": "invalid source response"}
    same_account = previous.get("account_id") in (None, account_id)
    same_revision = (selection_revision is None
                     or previous.get("selection_revision") in (None, selection_revision))
    common = {
        "account_id": account_id,
        "last_attempt_at": attempted_at,
        "selection_revision": selection_revision,
    }

    if result.get("connected"):
        merged = dict(result)
        merged.update(common)
        if result.get("partial") and result.get("error"):
            merged["refresh_state"] = "partial"
            merged["last_error"] = result["error"]
        else:
            merged["refresh_state"] = "ok"
            merged["last_error"] = None
        merged.update({
            "connected": True,
            "connection_status": "connected",
            "last_success_at": attempted_at,
            "superseded": False,
        })
        if selection_revision is None:
            merged.pop("selection_revision", None)
        return merged

    error = _bounded(result.get("error"), 300, "source unavailable")
    superseded = selection_revision is not None and not same_revision
    if same_account and same_revision and previous.get("last_success_at"):
        merged = dict(previous)
        merged.update(common)
        merged.update({
            # Retained readings remain usable, but their age and failed refresh are explicit.
            "connected": True,
            "connection_status": "temporary_error",
            "refresh_state": "error",
            "last_error": error,
            "superseded": False,
        })
        if selection_revision is None:
            merged.pop("selection_revision", None)
        return merged

    merged = {
        **common,
        "connected": False,
        "connection_status": "unknown",
        "refresh_state": "superseded" if superseded else "error",
        "last_success_at": None,
        "last_error": error,
        "items": [],
        "superseded": superseded,
    }
    if selection_revision is None:
        merged.pop("selection_revision", None)
    return merged


def atomic_json(path, value):
    """Replace a JSON document atomically so readers never observe half a write."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(value, indent=2))
    os.replace(tmp, path)


def selected_account(provider):
    try:
        settings = json.loads(CONNECTIONS.read_text())
        row = settings.get(provider) if isinstance(settings, dict) else None
        account = row.get("account") if isinstance(row, dict) else None
        return account if isinstance(account, str) and len(account) <= 256 else ""
    except (OSError, json.JSONDecodeError):
        return ""


def linked_accounts(provider):
    """Every account to read for a service, main first. Each has the label the owner gave it."""
    try:
        settings = json.loads(CONNECTIONS.read_text())
        row = settings.get(provider) if isinstance(settings, dict) else None
    except (OSError, json.JSONDecodeError):
        row = None
    row = row if isinstance(row, dict) else {}
    linked = [{"account": selected_account(provider), "label": str(row.get("label") or "Main")}]
    for extra in row.get("extra_accounts") or []:
        if isinstance(extra, dict) and isinstance(extra.get("account"), str):
            linked.append({"account": extra["account"], "label": str(extra.get("label") or "Other")})
    return linked


def service_off(provider):
    """True when the owner has paused or removed this service in Connections."""
    try:
        settings = json.loads(CONNECTIONS.read_text())
    except (OSError, json.JSONDecodeError):
        return False
    row = settings.get(provider) if isinstance(settings, dict) else None
    return isinstance(row, dict) and bool(row.get("paused") or row.get("removed"))


def off_reading():
    """What a switched-off service leaves in the cache: no mail or meeting details at all."""
    return {"connected": False, "connection_status": "off", "refresh_state": "off", "last_error": None,
            "last_attempt_at": datetime.now(timezone.utc).isoformat(), "superseded": False}


def accounts_key(linked):
    """Identifies the set of accounts behind a reading. One account keeps its plain id."""
    return "|".join(item["account"] for item in linked)


def calendar_selection():
    try:
        settings = json.loads(CONNECTIONS.read_text())
        row = settings.get(configured_calendar_provider(settings)) if isinstance(settings, dict) else None
        if not isinstance(row, dict):
            row = {}
        calendars = row.get("calendars") or [{"id": "primary", "name": "Primary"}]
        if not isinstance(calendars, list) or not 1 <= len(calendars) <= 5:
            calendars = [{"id": "primary", "name": "Primary"}]
        calendars = [c for c in calendars if isinstance(c, dict) and isinstance(c.get("id"), str)
                     and 0 < len(c["id"]) <= 256]
        return calendars or [{"id": "primary", "name": "Primary"}], int(row.get("calendar_revision") or 0)
    except (OSError, ValueError, TypeError):
        return [{"id": "primary", "name": "Primary"}], 0


def run_tool(slug, payload, account=""):
    """Run one Composio tool. Returns (data_dict, error_string)."""
    composio_bin = find_composio()
    try:
        if not composio_bin.is_file():
            return None, "composio CLI not found"
    except OSError:
        return None, "composio CLI not found"
    try:
        command = [str(composio_bin), "execute"]
        if account:
            command.extend(["--account", account])
        command.extend([slug, "-d", json.dumps(payload)])
        r = subprocess.run(command,
                           capture_output=True, text=True, timeout=CALL_TIMEOUT)
    except subprocess.TimeoutExpired:
        return None, f"{slug} timed out after {CALL_TIMEOUT}s"
    except (subprocess.SubprocessError, OSError) as e:
        return None, f"{slug} failed to start: {e}"
    if not r.stdout.strip():
        return None, f"{slug} returned nothing ({(r.stderr or '').strip()[:120]})"
    try:
        out = json.loads(r.stdout)
    except json.JSONDecodeError:
        return None, f"{slug} returned non-JSON"
    if not out.get("successful"):
        return None, f"{slug}: {str(out.get('error'))[:160]}"
    # Large results are written to a file instead of being returned inline.
    if out.get("storedInFile") and out.get("outputFilePath"):
        try:
            out = json.loads(Path(out["outputFilePath"]).read_text())
        except (OSError, json.JSONDecodeError) as e:
            return None, f"{slug}: could not read stored output ({e})"
    return (out.get("data") or {}), None


# Marketing mail pads its preheader with invisible characters so the preview line looks
# longer in a client. They render as visual noise in a snippet, so strip them.
INVISIBLES = dict.fromkeys(map(ord, "\u034f\u200b\u200c\u200d\u2060\ufeff\u00ad\u180e"), None)


def clean_text(s):
    return " ".join(html.unescape(s or "").translate(INVISIBLES).split())


def microsoft_mailbox():
    try:return json.loads(CONNECTIONS.read_text()).get('outlook',{}).get('mailbox','')
    except (OSError,ValueError,AttributeError):return ''


def poll_mail(account="",provider='gmail'):
    """One call, metadata only. `verbose: False` skips message bodies: 80 KB for 7 messages
    instead of 423 KB, and messageText comes back empty. Same single tool call as a bare
    count, so showing sender + subject costs nothing extra on the Composio bill."""
    # COUNTED, not estimated. Gmail's resultSizeEstimate extrapolates from the page size it is
    # given: asked for 12 it claimed 201 unread when the true number was 34. A page of 100 comes
    # back complete for any normal inbox, and the pages are walked when it does not - the only
    # number here that is actually true is the one we counted.
    if provider=='outlook':
        from microsoft_comms import poll_mail as outlook_mail
        return outlook_mail(account,microsoft_mailbox(),runner=run_tool)
    msgs, count, token, pages, partial = [], 0, None, 0, False
    while pages < MAIL_MAX_PAGES:
        payload = {"query": MAIL_QUERY, "verbose": False, "max_results": MAIL_PAGE}
        if token:
            payload["page_token"] = token
        data, err = run_tool("GMAIL_FETCH_EMAILS", payload, account)
        if err:
            if pages == 0:
                return {"connected": False, "error": err}
            partial = True          # a partial count beats replacing a real number with nothing
            break
        page = data.get("messages") or []
        if pages == 0:
            msgs = page             # the detail rows come from the newest page
        count += len(page)
        pages += 1
        token = data.get("nextPageToken") or data.get("next_page_token")
        if not token or not page:
            token = None
            break
    if token:
        partial = True              # more unread than we are willing to page through

    items = []
    for m in msgs[:MAIL_DETAIL]:
        raw = (m.get("sender") or "").strip()
        # senders arrive as "Name <addr>"; show the name, keep the address for the tooltip
        name, addr = raw, ""
        if "<" in raw and ">" in raw:
            name = raw.split("<")[0].strip().strip('"') or raw
            addr = raw.split("<")[1].split(">")[0].strip()
        preview = m.get("preview") or {}
        snippet = (preview.get("body") if isinstance(preview, dict) else "") or ""
        # Gmail hands these back HTML-encoded ("I&#39;m Joy"). Decode once HERE, at the
        # source, because the dashboard escapes on output (as it must) and would otherwise
        # render the entity literally. Decode at the source, escape at the sink.
        items.append({
            "from": clean_text(name)[:60],
            "addr": addr[:80],
            "subject": clean_text(m.get("subject")) [:120] or "(no subject)",
            "at": m.get("messageTimestamp"),
            "snippet": clean_text(snippet)[:160],
            "url": m.get("display_url") or "",
        })
    return {"connected": True, "unread": count, "capped": count > len(items),
            "partial": partial, "query": MAIL_QUERY, "items": items}


def zoho_event(raw, display_timezone):
    """Translate Zoho's basic timestamps into the existing validated event format."""
    if not isinstance(raw,dict) or raw.get('isdeleted'):return None
    dates=raw.get('dateandtime') or {}
    if not isinstance(dates,dict):return None
    try:
        zone=ZoneInfo(dates.get('timezone') or display_timezone)
        def stamp(key):
            value=dates.get(key) or raw.get(key)
            if raw.get('isallday'):
                return {'date':datetime.strptime(value,'%Y%m%d').date().isoformat()}
            parsed=datetime.fromisoformat(value.replace('Z','+00:00'))
            if parsed.tzinfo is None:parsed=parsed.replace(tzinfo=zone)
            return {'dateTime':parsed.isoformat()}
        start,end=stamp('start'),stamp('end')
        if raw.get('isallday') and end['date']==start['date']:
            end={'date':(datetime.strptime(start['date'],'%Y-%m-%d')+timedelta(days=1)).date().isoformat()}
    except (ValueError,TypeError,AttributeError,ZoneInfoNotFoundError):return None
    return {'id':str(raw.get('uid') or '')+':'+str(dates.get('start') or raw.get('start') or ''),
            'summary':raw.get('title'),'start':start,'end':end,
            'location':raw.get('location'),'description':raw.get('description'),
            'htmlLink':raw.get('weburl')}


def poll_calendar(account="", selection=None, previous=None, provider='googlecalendar'):
    """Read at most five calendars and two pages each, retaining failed calendars."""
    selection = selection or [{"id": "primary", "name": "Primary"}]
    previous = previous if isinstance(previous, dict) else {}
    discovery_calls=0
    if provider=='zoho_calendar' and any(c.get('id')=='primary' for c in selection):
        data,error=run_tool('ZOHO_CALENDAR_LIST_CALENDARS',{'category':'own','show_hidden_calendars':False},account)
        discovery_calls=1
        if error:return {'connected':False,'error':error,'calls_made':1}
        primary=next((c for c in (data or {}).get('calendars',[]) if isinstance(c,dict) and c.get('isdefault') and c.get('uid')),None)
        if not primary:return {'connected':False,'error':'No primary Zoho calendar is available.','calls_made':1}
        selection=[{'id':primary['uid'],'name':primary.get('name') or 'Primary','timezone':primary.get('timezone')} if c.get('id')=='primary' else c for c in selection]
    old_sources = previous.get("calendar_sources") or {}
    sources, errors, partial, calls_made, successes = {}, [], False, discovery_calls, 0
    primary_zone = next((c.get("timezone") for c in selection if c.get("id") == "primary"), None)
    primary_zone = primary_zone or next((c.get('timezone') for c in selection if c.get('timezone')),None) or previous.get("timezone")
    try:
        display_zone = ZoneInfo(primary_zone) if primary_zone else datetime.now().astimezone().tzinfo
    except (ZoneInfoNotFoundError, ValueError, TypeError):
        display_zone = datetime.now().astimezone().tzinfo
    now = datetime.now(display_zone)
    end = now + timedelta(days=7)
    for cal in selection[:5]:
        cid = cal["id"]
        rows, token, error, pages = [], None, None, 0
        while pages < 2:
            args = {"calendarId": cid, "timeMin": now.isoformat(), "timeMax": end.isoformat(),
                    "singleEvents": True, "orderBy": "startTime", "maxResults": 100}
            if token:
                args["pageToken"] = token
            calls_made += 1
            if provider=='outlook':
                from microsoft_comms import event, mailbox
                try:target=mailbox(microsoft_mailbox())
                except ValueError as exc:
                    error=str(exc);break
                args={'user_id':target,'start_datetime':now.isoformat(),'end_datetime':end.isoformat(),
                      'timezone':'UTC','top':100,'select':['id','subject','start','end','isAllDay','isCancelled','webLink','location']}
                if cid!='primary':args['calendar_id']=cid
                if token:args['page_token']=token
                data,error=run_tool('OUTLOOK_GET_CALENDAR_VIEW',args,account)
                if not error and isinstance(data,dict):
                    data={'items':[e for row in data.get('value',data.get('events',[])) if (e:=event(row))],
                          'next_page_token':data.get('next_page_token'),'timeZone':str(display_zone)}
            elif provider=='zoho_calendar':
                args={'calendar_id':cid,'range':{'start':now.astimezone(timezone.utc).strftime('%Y%m%dT%H%M%SZ'),
                      'end':end.astimezone(timezone.utc).strftime('%Y%m%dT%H%M%SZ')},'timezone':str(display_zone),'by_instance':True}
                data,error=run_tool('ZOHO_CALENDAR_LIST_EVENTS',args,account)
                if not error and isinstance(data,dict):
                    data={'items':[e for row in data.get('events',[]) if (e:=zoho_event(row,str(display_zone)))], 'timeZone':str(display_zone)}
            else:
                data, error = run_tool("GOOGLECALENDAR_EVENTS_LIST", args, account)
            if error:
                break
            if not isinstance(data, dict):
                error = "invalid calendar response"
                break
            rows.extend(data.get("items") or [])
            token = data.get("nextPageToken") or data.get("next_page_token")
            pages += 1
            if not token:
                break
        if error:
            errors.append(f"{cal.get('name') or cid}: {error}")
            saved = old_sources.get(cid) if isinstance(old_sources, dict) else None
            if isinstance(saved, dict):
                sources[cid] = {**saved, "refresh_state": "error", "last_error": error,
                                "last_attempt_at": datetime.now(timezone.utc).isoformat()}
            partial = True
            continue
        timezone_name = data.get("timeZone") or str(display_zone)
        successes += 1
        sources[cid] = {"name": cal.get("name") or cid, "timezone": timezone_name,
                        "items": normalise_events(rows, cal, str(display_zone)),
                        "partial": bool(token), "refresh_state": "ok", "last_error": None,
                        "last_attempt_at": datetime.now(timezone.utc).isoformat(),
                        "last_success_at": datetime.now(timezone.utc).isoformat()}
        partial |= bool(token)
    if not successes:
        return {"connected": False, "error": "; ".join(errors) or "no calendar reading",
                "calls_made": calls_made}
    def event_key(event):
        instant = (datetime.combine(_valid_ymd(event["start"]), datetime.min.time(), display_zone)
                   if event["all_day"] else _valid_datetime(event["start"]))
        return instant.timestamp(), event["uid"]
    events = sorted((event for source in sources.values() for event in source.get("items") or []
                     if isinstance(event, dict) and event.get("uid") and event.get("start")
                     and event.get("end") and (_valid_ymd(event["start"]) if event.get("all_day")
                     else _valid_datetime(event["start"]) and _valid_datetime(event["end"]))),
                    key=event_key)
    today = now.date().isoformat()
    active = [event for event in events if (event["end"] > today if event["all_day"]
              else _valid_datetime(event["end"]) > now)]

    def local_day(event):
        # Count by the display timezone's date, not the provider's offset in the string:
        # 23:30Z is already tomorrow in British Summer Time.
        if event["all_day"]:
            return event["start"]
        return _valid_datetime(event["start"]).astimezone(display_zone).date().isoformat()
    return {"connected": True, "today": sum(local_day(e) == today for e in active),
            "week": len(active), "upcoming_count": len(active), "next": active[0] if active else None,
            "items": active, "calendar_sources": sources, "partial": partial,
            "error": "; ".join(errors) if errors else None, "timezone": str(display_zone),
            "window_start": now.isoformat(), "window_end": end.isoformat(),
            "calls_made": calls_made}


def poll_all_mail(linked, previous=None, provider='gmail'):
    """One combined inbox reading. A failed account keeps its last reading and is reported."""
    if len(linked) == 1:
        return poll_mail(linked[0]["account"],provider=provider)
    saved = (previous or {}).get("by_account") or {}
    by_account, items, unread, errors, partial, succeeded = {}, [], 0, [], False, 0
    for item in linked:
        label = item["label"]
        result = poll_mail(item["account"],provider=provider)
        if result.get("connected"):
            succeeded += 1
            partial |= bool(result.get("partial"))
            entry = {"unread": result["unread"], "items": result["items"], "partial": bool(result.get("partial"))}
        else:
            partial = True
            errors.append(f"{label}: {_bounded(result.get('error'), 120, 'unavailable')}")
            old = saved.get(label) if isinstance(saved.get(label), dict) else {}
            entry = {"unread": old.get("unread") or 0, "items": old.get("items") or [], "partial": True}
        by_account[label] = entry
        unread += entry["unread"]
        items += [{**row, "account_label": label} for row in entry["items"]]
    if not succeeded:
        return {"connected": False, "error": "; ".join(errors)}
    items.sort(key=lambda row: str(row.get("at") or ""), reverse=True)
    shown = items[:MAIL_DETAIL * len(linked)]
    return {"connected": True, "unread": unread, "capped": unread > len(shown), "partial": partial,
            "query": MAIL_QUERY, "items": shown, "by_account": by_account,
            "error": "; ".join(errors) if errors else None}


def poll_all_calendars(linked, selection, previous=None, provider='googlecalendar'):
    """One combined agenda. Extra accounts read their primary calendar; a failed one keeps its last reading."""
    if len(linked) == 1:
        return poll_calendar(linked[0]["account"], selection, previous,provider=provider)
    saved = (previous or {}).get("by_account") or {}
    by_account, sources, events, errors, calls, partial, succeeded = {}, {}, [], [], 0, False, None
    for index, item in enumerate(linked):
        label = item["label"]
        old = saved.get(label) if isinstance(saved.get(label), dict) else {}
        result = poll_calendar(item["account"], selection if index == 0 else None, old,provider=provider)
        calls += result.get("calls_made", 0)
        if result.get("connected"):
            succeeded = succeeded or result
            partial |= bool(result.get("partial"))
            if result.get("error"):
                errors.append(f"{label}: {_bounded(result['error'], 120, 'unavailable')}")
        else:
            partial = True
            errors.append(f"{label}: {_bounded(result.get('error'), 120, 'unavailable')}")
            result = old
        by_account[label] = {key: result.get(key) for key in ("items", "calendar_sources", "today", "week", "timezone", "partial")}
        for key, source in (result.get("calendar_sources") or {}).items():
            if isinstance(source, dict):
                sources[f"{label}/{key}"] = {**source, "name": f"{label} · {source.get('name') or key}"}
        # "primary" means something different in each account, so ids are made unique per account.
        events += [{**event, "uid": f"{label}:{event['uid']}", "account_label": label,
                    "calendar_name": f"{label} · {event.get('calendar_name') or 'Calendar'}"}
                   for event in result.get("items") or [] if isinstance(event, dict) and event.get("uid")]
    if not succeeded:
        return {"connected": False, "error": "; ".join(errors) or "no calendar reading", "calls_made": calls}
    try:
        zone = ZoneInfo(succeeded.get("timezone"))
    except (ZoneInfoNotFoundError, ValueError, TypeError):
        zone = datetime.now().astimezone().tzinfo

    def instant(event):
        if event.get("all_day"):
            return datetime.combine(_valid_ymd(event["start"]), datetime.min.time(), zone).timestamp()
        return _valid_datetime(event["start"]).timestamp()
    events.sort(key=lambda event: (instant(event), event["uid"]))
    count = lambda key: sum(int(entry.get(key) or 0) for entry in by_account.values())
    return {"connected": True, "today": count("today"), "week": len(events), "upcoming_count": len(events),
            "next": events[0] if events else None, "items": events, "calendar_sources": sources,
            "by_account": by_account, "partial": partial, "error": "; ".join(errors) if errors else None,
            "timezone": succeeded.get("timezone"), "window_start": succeeded.get("window_start"),
            "window_end": succeeded.get("window_end"), "calls_made": calls}


def load_cache():
    try:
        return json.loads(CACHE.read_text())
    except (OSError, json.JSONDecodeError):
        return {}


def source_due(source, interval_min, force, checked_at=None):
    if force:
        return True
    source = source if isinstance(source, dict) else {}
    previous = source.get("last_attempt_at") or source.get("last_success_at") or checked_at
    if not previous:
        return True
    now = datetime.now().astimezone()
    if not (ACTIVE_HOURS[0] <= now.hour < ACTIVE_HOURS[1]):
        return False
    try:
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(previous)).total_seconds() / 60
        return age >= interval_min
    except (ValueError, TypeError):
        return True


def main():
    force = "--force" in sys.argv
    lock_handle = LOCKFILE.open("a+")
    try:
        fcntl.flock(lock_handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("skipped: another comms refresh is running")
        return 0
    previous = load_cache()
    poll_mail_now = source_due(previous.get("mail"), MAIL_INTERVAL_MIN, force, previous.get("checked_at"))
    poll_calendar_now = source_due(previous.get("calendar"), CALENDAR_INTERVAL_MIN, force, previous.get("checked_at"))
    if not poll_mail_now and not poll_calendar_now:
        print("skipped: sources are current")
        return 0
    job_id = str(uuid.uuid4())
    started_at = datetime.now(timezone.utc).isoformat()
    atomic_json(REFRESH, {"schema_version": 1, "id": job_id, "state": "running",
                          "pid": os.getpid(), "started_at": started_at,
                          "sources": {"mail": "pending" if poll_mail_now else "current",
                                      "calendar": "pending" if poll_calendar_now else "current"}})
    mail = previous.get("mail") if isinstance(previous.get("mail"), dict) else {}
    cal = previous.get("calendar") if isinstance(previous.get("calendar"), dict) else {}
    mail_calls = 0
    cal_calls = 0
    from comms_sources import home_sources
    try:sources=home_sources(json.loads(CONNECTIONS.read_text()))
    except (OSError,ValueError):sources=home_sources({})
    mail_provider=sources['mail']['provider']
    if mail.get('provider','gmail')!=mail_provider or (mail_provider=='outlook' and mail.get('mailbox')!=microsoft_mailbox()):mail={}
    if cal.get('provider','googlecalendar')!=sources['calendar']['provider'] or (sources['calendar']['provider']=='outlook' and cal.get('mailbox')!=microsoft_mailbox()):cal={}
    if poll_mail_now and service_off(mail_provider):
        mail = off_reading()
    elif poll_mail_now:
        mail_accounts = linked_accounts(mail_provider)
        mail_result = poll_all_mail(mail_accounts, mail, provider=mail_provider)
        attempted_at = datetime.now(timezone.utc).isoformat()
        mail = merge_source(mail, mail_result, attempted_at, accounts_key(mail_accounts))
        mail_calls = 1
        atomic_json(REFRESH, {"schema_version": 1, "id": job_id, "state": "running",
                              "pid": os.getpid(), "started_at": started_at,
                              "sources": {"mail": mail["refresh_state"],
                                          "calendar": "pending" if poll_calendar_now else "current"}})
    if poll_mail_now:
        mail['provider']=mail_provider
        if mail_provider=='outlook':mail['mailbox']=microsoft_mailbox()
    try:calendar_provider=configured_calendar_provider(json.loads(CONNECTIONS.read_text()))
    except (OSError,ValueError):calendar_provider='googlecalendar'
    if poll_calendar_now and service_off(calendar_provider):
        cal = off_reading()
    elif poll_calendar_now:
        calendar_accounts = linked_accounts(calendar_provider)
        selection, revision = calendar_selection()
        cal_result = poll_all_calendars(calendar_accounts, selection, cal,provider=calendar_provider)
        _, current_revision = calendar_selection()
        if current_revision != revision:
            cal_result = {"connected": False, "error": "calendar selection changed during refresh"}
        attempted_at = datetime.now(timezone.utc).isoformat()
        cal = merge_source(cal, cal_result, attempted_at, accounts_key(calendar_accounts),
                           selection_revision=current_revision)
        cal['provider']=calendar_provider
        if calendar_provider=='outlook':cal['mailbox']=microsoft_mailbox()
        cal_calls = cal_result.get("calls_made", 0)
    out = {
        "schema_version": 2,
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "checked_local": datetime.now().astimezone().strftime("%Y-%m-%d %H:%M %Z"),
        "mail": mail,
        "calendar": cal,
        "calls_made": mail_calls + cal_calls,
    }
    atomic_json(CACHE, out)
    completed_at = datetime.now(timezone.utc).isoformat()
    states = [mail.get("refresh_state"), cal.get("refresh_state")]
    state = "completed" if all(value in ("ok", "off") for value in states if value) else "partial"
    atomic_json(REFRESH, {"schema_version": 1, "id": job_id, "state": state,
                          "pid": os.getpid(), "started_at": started_at,
                          "completed_at": completed_at,
                          "sources": {"mail": mail["refresh_state"],
                                      "calendar": cal["refresh_state"]}})
    print(f"mail: {mail.get('unread', mail.get('error'))} | "
          f"calendar next 7 days: {cal.get('week', cal.get('error'))}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
