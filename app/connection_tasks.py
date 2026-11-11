"""One-call tools for the jobs people ask for most.

The general connection tools take several model round trips: search for an action, read its schema, run it.
These do the common jobs in one call and return only what is worth saying. They use the same permission checks,
and anything that changes data goes through the same owner review as every other action.
"""
import concurrent.futures
import datetime
import json
import os
import re
import urllib.parse

import connection_actions as actions
import connections as c

MAIL = 'gmail'
CALENDAR = 'googlecalendar'
_EMAIL = re.compile(r'[^@\s]+@[^@\s]+\.[^@\s]+')
_ACCOUNT = {'account': {'type': 'string', 'description': 'Which account to use, by its label.'}}


def _text(body, name, limit, required=False):
    value = body.get(name, '')
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise c.ConnectionError(f'{name} must be text under {limit} characters.' if value else f'{name} is required.')
    return value.strip()


def _accounts(provider, account):
    """The account labels to read: the one asked for, or every account agents may use."""
    if account:
        return [account]
    labels = [row['label'] for row in c.linked_accounts(provider) if row['access'] != 'home_only']
    return labels if len(labels) > 1 else [None]


def _read_each(provider, body, read):
    """Run read(label) per account at once. One failing account does not lose the others."""
    labels = _accounts(provider, _text(body, 'account', 100))

    def attempt(label):
        try:
            return label, read(label), None
        except c.ConnectionError as error:
            return label, [], str(error)

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(labels)) as pool:
        finished = list(pool.map(attempt, labels))
    items = [{**item, **({'account': label} if label else {})} for label, found, _ in finished for item in found]
    errors = [{'account': label or 'default', 'error': error} for label, _, error in finished if error]
    if errors and not items and len(errors) == len(labels):
        raise c.ConnectionError(errors[0]['error'])
    return items, errors


def _local_zone():
    target = os.path.realpath('/etc/localtime')
    return target.split('zoneinfo/', 1)[1] if 'zoneinfo/' in target else None


def calendar_agenda(body, profile=None):
    try:
        first = datetime.date.fromisoformat(_text(body, 'date', 10)) if body.get('date') else datetime.date.today()
    except ValueError:
        raise c.ConnectionError('date must look like 2026-11-09.') from None
    days = body.get('days', 1)
    if not isinstance(days, int) or isinstance(days, bool) or not 1 <= days <= 14:
        raise c.ConnectionError('days must be from 1 to 14.')
    # Built from local midnights, so a day that changes the clocks still covers the whole day.
    start = datetime.datetime.combine(first, datetime.time.min).astimezone()
    end = datetime.datetime.combine(first + datetime.timedelta(days=days), datetime.time.min).astimezone()

    def read(label):
        account = actions.read_connection(CALENDAR, profile, label)['account']
        query = urllib.parse.urlencode({'singleEvents': 'true', 'orderBy': 'startTime', 'maxResults': 50,
                                        'timeMin': start.isoformat(), 'timeMax': end.isoformat(),
                                        'fields': 'items(summary,start,end,location,status)'})
        data = c.proxy(CALENDAR, account, 'https://www.googleapis.com/calendar/v3/calendars/primary/events?' + query)
        return [{'title': item.get('summary') or '(no title)',
                 'start': item.get('start', {}).get('dateTime') or item.get('start', {}).get('date'),
                 'end': item.get('end', {}).get('dateTime') or item.get('end', {}).get('date'),
                 'all_day': 'date' in item.get('start', {}),
                 **({'location': item['location']} if item.get('location') else {})}
                for item in (data.get('items', []) if isinstance(data, dict) else [])
                if item.get('status') != 'cancelled']

    events, errors = _read_each(CALENDAR, body, read)
    events.sort(key=lambda event: str(event['start']))
    return {'from': first.isoformat(), 'days': days, 'events': events, **({'errors': errors} if errors else {})}


def mail_inbox(body, profile=None):
    query = _text(body, 'query', 500) or 'is:unread in:inbox'
    limit = body.get('limit', 5)
    if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= 10:
        raise c.ConnectionError('limit must be from 1 to 10.')

    def read(label):
        account = actions.read_connection(MAIL, profile, label)['account']
        result = c.run(['execute', 'GMAIL_FETCH_EMAILS', '--account', account, '-d', json.dumps(
            {'query': query, 'max_results': limit, 'verbose': False, 'include_payload': False})], timeout=45)
        if not isinstance(result, dict) or result.get('successful') is False or result.get('error'):
            raise c.ConnectionError('Gmail could not complete that search.')
        data = result.get('data') if isinstance(result.get('data'), dict) else {}
        return [{'from': item.get('sender') or '', 'subject': item.get('subject') or '(no subject)',
                 'preview': str((item.get('preview') or {}).get('body') or '')[:160],
                 'received': item.get('messageTimestamp') or '', 'thread_id': item.get('threadId') or ''}
                for item in data.get('messages') or [] if isinstance(item, dict)]

    messages, errors = _read_each(MAIL, body, read)
    messages.sort(key=lambda message: str(message['received']), reverse=True)
    return {'query': query, 'messages': messages, **({'errors': errors} if errors else {})}


def calendar_schedule(body, profile=None):
    title = _text(body, 'title', 300, required=True)
    try:
        start = datetime.datetime.fromisoformat(_text(body, 'start', 40, required=True))
    except ValueError:
        raise c.ConnectionError('start must look like 2026-11-09T14:30:00.') from None
    minutes = body.get('duration_minutes', 30)
    if not isinstance(minutes, int) or isinstance(minutes, bool) or not 1 <= minutes <= 1440:
        raise c.ConnectionError('duration_minutes must be from 1 to 1440.')
    guests = body.get('attendees', [])
    if not isinstance(guests, list) or len(guests) > 20 or not all(isinstance(g, str) and _EMAIL.fullmatch(g) for g in guests):
        raise c.ConnectionError('attendees must be up to 20 email addresses.')
    hours, remainder = divmod(minutes, 60)
    arguments = {'summary': title, 'start_datetime': start.strftime('%Y-%m-%dT%H:%M:%S'),
                 'event_duration_hour': hours, 'event_duration_minutes': remainder,
                 'create_meeting_room': bool(body.get('video_link', False))}
    zone = _local_zone()
    if zone:
        arguments['timezone'] = zone
    if guests:
        arguments['attendees'] = guests
    for field, target, limit in (('location', 'location', 500), ('notes', 'description', 4000)):
        value = _text(body, field, limit)
        if value:
            arguments[target] = value
    summary = f'Add "{title}" on {start:%a %d %b at %H:%M} for {minutes} minutes'
    if guests:
        summary += ' with ' + ', '.join(guests)
    return actions.stage({'provider': CALENDAR, 'slug': 'GOOGLECALENDAR_CREATE_EVENT', 'arguments': arguments,
                          'summary': summary[:500], 'account': body.get('account')}, profile)


def mail_send(body, profile=None):
    message = _text(body, 'body', 20000, required=True)
    to = _text(body, 'to', 320)
    thread = _text(body, 'thread_id', 100)
    if to and not _EMAIL.fullmatch(to):
        raise c.ConnectionError('to must be one email address.')
    if thread:
        arguments, slug = {'thread_id': thread, 'message_body': message}, 'GMAIL_REPLY_TO_THREAD'
        if to:
            arguments['recipient_email'] = to
        summary = f'Reply{" to " + to if to else ""}: {message}'
    else:
        subject = _text(body, 'subject', 500, required=True)
        if not to:
            raise c.ConnectionError('to is required for a new email.')
        arguments, slug = {'recipient_email': to, 'subject': subject, 'body': message}, 'GMAIL_SEND_EMAIL'
        summary = f'Email {to}, "{subject}": {message}'
    return actions.stage({'provider': MAIL, 'slug': slug, 'arguments': arguments, 'summary': summary[:500],
                          'account': body.get('account')}, profile)


def _tool(name, description, properties, required=()):
    return {'name': name, 'description': description, 'inputSchema': {
        'type': 'object', 'properties': properties, 'required': list(required), 'additionalProperties': False}}


def tools(providers):
    """Definitions for the jobs this agent's connections allow."""
    found = []
    if CALENDAR in providers:
        found.append(_tool('scylax_connection_calendar_agenda',
            "Use first for what is on the calendar. Returns a day's events in one call, across every account.",
            {'date': {'type': 'string', 'description': 'YYYY-MM-DD. Today when left out.'},
             'days': {'type': 'integer', 'minimum': 1, 'maximum': 14}, **_ACCOUNT}))
        found.append(_tool('scylax_connection_calendar_schedule',
            'Use first to add a calendar event. The owner reviews it unless this connection has full access.',
            {'title': {'type': 'string'}, 'start': {'type': 'string', 'description': 'Local time, YYYY-MM-DDTHH:MM:SS.'},
             'duration_minutes': {'type': 'integer', 'minimum': 1, 'maximum': 1440},
             'attendees': {'type': 'array', 'items': {'type': 'string'}, 'maxItems': 20},
             'location': {'type': 'string'}, 'notes': {'type': 'string'},
             'video_link': {'type': 'boolean', 'description': 'Add a Google Meet link. Off unless asked for.'}, **_ACCOUNT},
            ('title', 'start')))
    if MAIL in providers:
        found.append(_tool('scylax_connection_mail_inbox',
            'Use first for email. Returns sender, subject and preview in one call, across every account. Unread inbox by default.',
            {'query': {'type': 'string', 'description': 'Gmail search, such as from:sam newer_than:2d.'},
             'limit': {'type': 'integer', 'minimum': 1, 'maximum': 10}, **_ACCOUNT}))
        found.append(_tool('scylax_connection_mail_send',
            'Use first to send an email, or to reply by passing thread_id from the inbox tool. The owner reviews it unless this account has full access.',
            {'to': {'type': 'string'}, 'subject': {'type': 'string'}, 'body': {'type': 'string'},
             'thread_id': {'type': 'string'}, **_ACCOUNT}, ('body',)))
    return found


HANDLERS = {'scylax_connection_calendar_agenda': calendar_agenda, 'scylax_connection_calendar_schedule': calendar_schedule,
            'scylax_connection_mail_inbox': mail_inbox, 'scylax_connection_mail_send': mail_send}
