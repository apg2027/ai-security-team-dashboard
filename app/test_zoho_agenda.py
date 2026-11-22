import unittest
import json,tempfile
from pathlib import Path
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
from test_comms import poller


class ZohoAgendaTests(unittest.TestCase):
    def test_invalid_source_settings_cannot_break_home_or_supply_an_external_host(self):
        from comms_sources import home_sources
        for settings in (None,{'googlecalendar':[],'gmail':'bad'},
                         {'zoho_mail':{'account':'work','region':['bad']}}):
            sources=home_sources(settings)
            self.assertTrue(sources['mail']['web_url'].startswith(('https://mail.google.com/','https://mail.zoho.com/')))

    def test_zoho_calendar_picker_uses_provider_scoped_ids_and_keeps_google_selection(self):
        import connections
        with tempfile.TemporaryDirectory() as folder:
            config=Path(folder)/'connections.json'
            config.write_text(json.dumps({'zoho_calendar':{'account':'zoho-work'},'googlecalendar':{'calendars':[{'id':'existing-google'}]}}))
            def fetch(args,**kwargs):
                self.assertIn('ZOHO_CALENDAR_LIST_CALENDARS',args)
                self.assertIn('zoho-work',args)
                return {'successful':True,'data':{'calendars':[{'uid':'zoho-uid','name':'Work','isdefault':True,'timezone':'Europe/London'}]}}
            with patch.object(connections,'CONFIG',config),patch.object(connections,'accounts',return_value={'zoho_calendar':[{'id':'zoho-work','status':'ACTIVE'}]}),patch.object(connections,'run',side_effect=fetch),patch('server.start_comms_refresh'):
                selection=connections.save_calendars({'provider':'zoho_calendar','ids':['zoho-uid']})
                self.assertEqual(selection['provider'],'zoho_calendar')
                self.assertEqual(selection['calendars'][0]['id'],'zoho-uid')
                self.assertEqual(json.loads(config.read_text())['googlecalendar']['calendars'],[{'id':'existing-google'}])

    def test_home_uses_configured_zoho_sources_and_european_web_links(self):
        from comms_sources import calendar_provider, home_sources
        settings={'zoho_calendar':{'account':'calendar-work','region':'eu'},
                  'zoho_mail':{'account':'mail-work','region':'eu'}}
        self.assertEqual(calendar_provider(settings),'zoho_calendar')
        links=home_sources(settings)
        self.assertEqual(links['mail']['web_url'],'https://mail.zoho.eu/zm/#mail/folder/inbox')
        self.assertEqual(links['calendar']['web_url'],'https://calendar.zoho.eu/')
        settings['googlecalendar']={'account':'existing-google'}
        self.assertEqual(calendar_provider(settings),'googlecalendar')
        settings['googlecalendar']['paused']=True
        self.assertEqual(calendar_provider(settings),'googlecalendar')

    def test_zoho_primary_is_resolved_and_events_use_only_the_assigned_zoho_account(self):
        now=datetime.now(timezone.utc)
        start=(now+timedelta(hours=1)).strftime('%Y%m%dT%H%M%SZ')
        end=(now+timedelta(hours=2)).strftime('%Y%m%dT%H%M%SZ')
        def fetch(slug,args,account):
            self.assertEqual(account,'zoho-work')
            if slug=='ZOHO_CALENDAR_LIST_CALENDARS':
                return {'calendars':[{'uid':'work-calendar','name':'Work','isdefault':True,'timezone':'Europe/London'}]},None
            self.assertEqual(slug,'ZOHO_CALENDAR_LIST_EVENTS')
            self.assertEqual(args['calendar_id'],'work-calendar')
            self.assertIn('range',args)
            return {'events':[{'uid':'meeting','title':'Review','dateandtime':{'start':start,'end':end,'timezone':'Europe/London'},'isallday':False}]},None
        with patch.object(poller,'run_tool',side_effect=fetch) as run:
            result=poller.poll_calendar('zoho-work',provider='zoho_calendar')
        self.assertTrue(result['connected'])
        self.assertEqual(result['week'],1)
        self.assertEqual(result['items'][0]['summary'],'Review')
        self.assertEqual(result['items'][0]['calendar_id'],'work-calendar')
        self.assertEqual(run.call_count,2)

    def test_empty_zoho_calendar_is_a_successful_empty_agenda(self):
        replies=[({'calendars':[{'uid':'work','isdefault':True,'timezone':'Europe/London'}]},None),({'events':[]},None)]
        with patch.object(poller,'run_tool',side_effect=replies):
            result=poller.poll_calendar('zoho-work',provider='zoho_calendar')
        self.assertTrue(result['connected']);self.assertEqual(result['items'],[]);self.assertEqual(result['week'],0)

    def test_zoho_discovery_failure_does_not_fall_back_to_google(self):
        with patch.object(poller,'run_tool',return_value=(None,'authorization unavailable')) as run:
            result=poller.poll_calendar('zoho-work',provider='zoho_calendar')
        self.assertFalse(result['connected'])
        self.assertIn('authorization unavailable',result['error'])
        self.assertEqual(run.call_args.args[0],'ZOHO_CALENDAR_LIST_CALENDARS')

    def test_zoho_all_day_and_local_timed_values_are_normalised(self):
        event=poller.zoho_event({'uid':'day','title':'Offsite','isallday':True,
                                'dateandtime':{'start':'20990101','end':'20990102'}},'Europe/London')
        self.assertEqual(event['start'],{'date':'2099-01-01'})
        timed=poller.zoho_event({'uid':'series','title':'Review','dateandtime':{
            'start':'20260701T100000','end':'20260701T110000','timezone':'Europe/London'}},'Europe/London')
        self.assertEqual(timed['start']['dateTime'],'2026-07-01T10:00:00+01:00')
        self.assertIsNone(poller.zoho_event({'uid':'bad','dateandtime':{'start':'bad','end':'bad'}},'Europe/London'))
