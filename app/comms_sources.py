"""Configured Home sources and allowlisted web destinations; no network or credentials."""
REGIONS={'com','eu','in','com.au','com.cn','jp','ca','sa','ae','uk','sg'}


def _row(settings,provider):
    value=settings.get(provider) if isinstance(settings,dict) else None
    return value if isinstance(value,dict) else {}


def calendar_provider(settings):
    if _row(settings,'outlook').get('account'):
        return 'outlook'
    if _row(settings,'googlecalendar').get('account'):
        return 'googlecalendar'
    return 'zoho_calendar' if _row(settings,'zoho_calendar').get('account') else 'googlecalendar'


def home_sources(settings):
    mail='zoho_mail' if not _row(settings,'gmail').get('account') and _row(settings,'zoho_mail').get('account') else 'gmail'
    if _row(settings,'outlook').get('account'):mail='outlook'
    calendar=calendar_provider(settings)
    result={}
    for kind,provider in [('mail',mail),('calendar',calendar)]:
        region=_row(settings,provider).get('region','com')
        if not isinstance(region,str) or region not in REGIONS:region='com'
        url=('https://mail.google.com/mail/u/0/#inbox' if kind=='mail' else 'https://calendar.google.com/calendar/u/0/r')
        if provider.startswith('zoho_'):
            url=('https://mail.zoho.'+region+'/zm/#mail/folder/inbox' if kind=='mail' else 'https://calendar.zoho.'+region+'/')
        if provider=='outlook':
            from urllib.parse import quote
            from microsoft_comms import mailbox
            try:target=mailbox(_row(settings,provider).get('mailbox'))
            except ValueError:target=''
            url='https://outlook.office.com/'+('mail/' if kind=='mail' else 'calendar/')+quote(target,safe='@')+'/'
        result[kind]={'provider':provider,'web_url':url}
    return result
