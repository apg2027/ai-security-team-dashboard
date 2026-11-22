import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from test_comms import poller

MAILBOX = 'securityteam@scylax537.onmicrosoft.com'


class MicrosoftWorkspaceTests(unittest.TestCase):
    def test_microsoft_is_source_when_zoho_is_paused(self):
        from comms_sources import home_sources
        sources = home_sources({'outlook': {'account': 'work', 'mailbox': MAILBOX},
                                'zoho_mail': {'account': 'old', 'paused': True},
                                'zoho_calendar': {'account': 'old', 'paused': True}})
        self.assertEqual(sources['mail']['provider'], 'outlook')
        self.assertEqual(sources['calendar']['provider'], 'outlook')
        self.assertIn(MAILBOX, sources['mail']['web_url'])

    def test_mail_reads_only_shared_mailbox_metadata_and_pages(self):
        from microsoft_comms import poll_mail
        replies = [({'value': [{'id':'one','subject':'Review','from':{'emailAddress':{'name':'Team','address':'team@example.com'}}}],
                     'next_page_token':'opaque'}, None), ({'value': []}, None)]
        with patch('microsoft_comms.run_tool', side_effect=replies) as run:
            result = poll_mail('work', MAILBOX)
        self.assertTrue(result['connected'])
        self.assertEqual(result['unread'], 1)
        for call in run.call_args_list:
            slug, args, account = call.args
            self.assertEqual(slug, 'OUTLOOK_LIST_MESSAGES')
            self.assertEqual(args['user_id'], MAILBOX)
            self.assertEqual(account, 'work')
            self.assertNotIn('body', args['select'])
            self.assertNotIn('bodyPreview', args['select'])

    def test_mailbox_must_be_explicit(self):
        from microsoft_comms import poll_mail
        with patch('microsoft_comms.run_tool') as run:
            result = poll_mail('work', '')
        self.assertFalse(result['connected'])
        run.assert_not_called()

    def test_outlook_calendar_uses_calendar_view_and_utc_event_dates(self):
        now = poller.datetime.now(poller.timezone.utc)
        event = {'id':'occurrence','subject':'Review','start':{'dateTime':(now+poller.timedelta(hours=1)).replace(tzinfo=None).isoformat(),'timeZone':'UTC'},
                 'end':{'dateTime':(now+poller.timedelta(hours=2)).replace(tzinfo=None).isoformat(),'timeZone':'UTC'}}
        with tempfile.TemporaryDirectory() as folder:
            config = Path(folder)/'connections.json'
            config.write_text(json.dumps({'outlook':{'mailbox':MAILBOX}}))
            with patch.object(poller,'CONNECTIONS',config), patch.object(poller,'run_tool',return_value=({'value':[event]},None)) as run:
                result = poller.poll_calendar('work',provider='outlook')
        self.assertTrue(result['connected'])
        self.assertEqual(result['week'],1)
        self.assertEqual(run.call_args.args[0],'OUTLOOK_GET_CALENDAR_VIEW')
        self.assertEqual(run.call_args.args[1]['user_id'],MAILBOX)

    def test_agents_cannot_change_outlook_mailbox_or_use_untargeted_tools(self):
        from microsoft_comms import scoped_arguments
        schema = {'properties':{'user_id':{'type':'string'}}}
        self.assertEqual(scoped_arguments({'mailbox':MAILBOX},{},schema)['user_id'],MAILBOX)
        with self.assertRaises(ValueError):
            scoped_arguments({'mailbox':MAILBOX},{'user_id':'other@example.com'},schema)
        with self.assertRaises(ValueError):
            scoped_arguments({'mailbox':MAILBOX},{},{'properties':{}})
        with self.assertRaises(ValueError):
            scoped_arguments({'mailbox':MAILBOX},{'next_link':'https://graph.microsoft.com/v1.0/me/messages'},schema)

    def test_shared_calendar_selection_saves_in_the_microsoft_account(self):
        import connections
        with tempfile.TemporaryDirectory() as folder:
            config=Path(folder)/'connections.json'
            config.write_text(json.dumps({'outlook':{'account':'work','mailbox':MAILBOX}}))
            with patch.object(connections,'CONFIG',config), patch.object(connections,'accounts',return_value={'outlook':[{'id':'work','status':'ACTIVE'}]}), patch('server.start_comms_refresh'):
                result=connections.save_calendars({'provider':'outlook','ids':['primary']})
        self.assertEqual(result['provider'],'outlook')
        self.assertEqual(result['account'],'work')
        self.assertEqual(result['calendars'][0]['timezone'],'Europe/London')

if __name__ == '__main__':
    unittest.main()
