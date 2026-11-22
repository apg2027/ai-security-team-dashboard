"""Microsoft Home adapters and mailbox targeting. No credentials are stored here."""
import json
import re
from datetime import datetime, timezone
from urllib.parse import quote

MAILBOX = re.compile(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}")


def mailbox(value):
    if not isinstance(value, str) or not MAILBOX.fullmatch(value):
        raise ValueError('Choose an explicit Microsoft mailbox email address.')
    return value.lower()


def scoped_arguments(row, arguments, definition):
    target = mailbox(row.get('mailbox'))
    if 'user_id' not in definition.get('properties', {}):
        raise ValueError('This Outlook tool cannot be scoped to the selected mailbox.')
    user=arguments.get('user_id','me')
    if not isinstance(user,str) or user.lower() not in ('me',target):
        raise ValueError('This connection is limited to the selected Microsoft mailbox.')
    if any(arguments.get(key) for key in ('page_token','next_link','url','request_url')):
        # Continuation tokens may embed a different mailbox; agents cannot supply them.
        raise ValueError('Use a fresh mailbox query instead of an Outlook continuation token.')
    return {**arguments, 'user_id': target}


def run_tool(slug, arguments, account):
    import connections
    try:
        result = connections.run(['execute', slug, '--account', account, '-d', json.dumps(arguments)])
        if not result.get('successful'):
            return None, 'Microsoft reading is unavailable. Check account permissions.'
        return result.get('data') or {}, None
    except connections.ConnectionError:
        return None, 'Microsoft reading is unavailable. Check account permissions.'


def poll_mail(account, target, runner=None):
    try:
        target = mailbox(target)
    except ValueError as error:
        return {'connected': False, 'error': str(error)}
    if not account:
        return {'connected': False, 'error': 'Choose an active Microsoft account.'}
    runner = runner or run_tool
    rows, token, partial = [], None, False
    for _ in range(10):
        args = {'user_id': target, 'folder': 'inbox', 'is_read': False, 'top': 100,
                'select': ['id', 'subject', 'from', 'receivedDateTime', 'webLink']}
        if token:
            args['page_token'] = token
        data, error = runner('OUTLOOK_LIST_MESSAGES', args, account)
        if error:
            if not rows:
                return {'connected': False, 'error': error}
            partial = True
            break
        if not isinstance(data, dict):
            return {'connected': False, 'error': 'Invalid Microsoft inbox response.'}
        page = data.get('value', data.get('messages', []))
        if not isinstance(page, list):
            return {'connected': False, 'error': 'Invalid Microsoft inbox response.'}
        rows.extend(row for row in page if isinstance(row, dict))
        token = data.get('next_page_token')
        if not token:
            break
    else:
        partial = bool(token)
    items = []
    for row in rows[:8]:
        origin = row.get('from')
        sender = origin.get('emailAddress') if isinstance(origin,dict) else {}
        sender = sender if isinstance(sender,dict) else {}
        items.append({'from': str(sender.get('name') or sender.get('address') or '')[:60],
                      'addr': str(sender.get('address') or '')[:80],
                      'subject': str(row.get('subject') or '(no subject)')[:120],
                      'at': row.get('receivedDateTime'), 'snippet': '',
                      'url': row.get('webLink') or 'https://outlook.office.com/mail/' + quote(target, safe='@') + '/'})
    return {'connected': True, 'unread': len(rows), 'items': items,
            'capped': len(rows) > len(items), 'partial': partial, 'query': 'Unread Microsoft inbox'}


def event(raw):
    if not isinstance(raw, dict) or raw.get('isCancelled'):
        return None
    try:
        dates = {}
        for key in ('start', 'end'):
            value = raw[key]
            if raw.get('isAllDay'):
                dates[key] = {'date': value['dateTime'][:10]}
            else:
                if value.get('timeZone', 'UTC') not in ('UTC', 'Etc/UTC'):
                    return None
                stamp = datetime.fromisoformat(value['dateTime'].replace('Z', '+00:00'))
                dates[key] = {'dateTime': stamp.replace(tzinfo=stamp.tzinfo or timezone.utc).isoformat()}
        return {'id': raw['id'], 'summary': raw.get('subject'), **dates,
                'htmlLink': raw.get('webLink'), 'location': (raw.get('location') or {}).get('displayName')}
    except (KeyError, TypeError, ValueError):
        return None
