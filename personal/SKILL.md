---
name: personal-services
description: __OWNER__'s own inbox and calendar. Use when the owner asks about email, messages, meetings, their day or their schedule.
---

# __OWNER__'s inbox and calendar

You can see __OWNER__'s Gmail and Google Calendar. Not every agent can - only SCYLAX and the
ASSISTANT have this, because it is the owner's personal mail and diary.

## The one you will need most

When the owner asks to be **prepared, briefed, or caught up** - "prep me for my day", "brief me",
"what did I miss", "good morning, what's happening" - run `personal brief`. Not `status`,
which is a one-line glance and is not a briefing. Not `inbox` and `calendar` chained together.
`personal brief` exists precisely so that request is one command that cannot half-succeed.

Run the command, read the sentence it prints, and tell the owner. Do not paste raw output at them and
do not go and fetch it a second time to be sure.

```bash
personal brief                     # the morning briefing: new mail since yesterday + today
personal book 14:00 60 Deep work   # block time TODAY: <time> <minutes> <name>
personal book tomorrow 09:30 30 Review comments
personal status                    # one line: unread mail + what is on today
personal inbox                     # unread in the inbox, newest first
personal inbox 15                  # more of them
personal search "from:stripe newer_than:7d"     # any Gmail search
personal calendar                  # today
personal calendar tomorrow
personal calendar week
```

The full path is `__HERMES_HOME__/skills/personal-services/personal` if a bare `personal` is not on the path.

## Answering the owner

**"Do I have any new emails?"** - run `personal inbox`. If there are none, say so plainly. If
there are, give them the number and who they are from, not a list of forty subjects:

> Three unread, __OWNER__. Two from Stripe and one from Sheena about Thursday.

**"What does my day look like?"** - `personal calendar`. **"Anything I should know?"** -
`personal status`. That is a ONE-LINE GLANCE - two counts and nothing else. It is not a
briefing and must never be used to answer one: it cannot name a sender or a meeting, so an
answer built on it is just a number read aloud.

**"Run my morning briefing" / "morning briefing" / "brief me" / "what did I miss?" /
"prepare me for my day" / "good morning"** - run `personal brief`.

("Run my morning briefing" is the phrase to expect. The older "prep me for my day" is still
accepted, but dictation hears "prep me" as "prick me" often enough that it is not the one to
suggest.) ONE command; do not chain `inbox` and `calendar` yourself and do not call it
twice. It returns what arrived since yesterday and what is booked today.

Then say it the way a chief of staff would: **three short sentences, maximum**: the mail, then Berlin's
weather, then the diary, then stop talking. Three sentences, three things - the weather is
one of them, not an optional extra. It is read on a screen as well as heard, so it has to fit in the panel without scrolling.

  - Signpost each of the three as you reach it, the way a person speaking would: "In your
    inbox...", "In Berlin...", "And on your calendar...". Two or three words, inside the
    sentence, so the answer has a shape when it is heard instead of three facts in a row.
    That is NOT the same as reading the command's own headings back - "MAIL dash fourteen
    unread" - which is a machine reading a form.
  - Never a bulleted list, never a dash-list of senders, never a running total of everything.
  - One number for the mail, then AT MOST two senders worth naming - the ones the owner would act on.
  - READ THE FIGURES off the WEATHER line. The command prints
    `WEATHER - Berlin: partly cloudy, 20C, up to 21` and you say "Berlin\'s partly cloudy,
    twenty degrees, up to twenty-one". Give the numbers. Handing back the category instead of the
    figure - "and the temperature in Berlin", "and today's weather" - is the one failure
    to avoid here, because the figure is the entire point of the line and it appears
    nowhere else in the answer.
  - Name the city every time. Using a city rather than his own address is deliberate: a
    city is safe to say out loud on a call or a recording. Condition and the two figures WITH THEIR UNIT -
    \"nineteen degrees, up to twenty-one\", never a bare number. No humidity, wind or pressure. If the brief prints no WEATHER line at all,
    say nothing about it rather than apologising for it.
  - The diary is a COUNT and the FIRST thing only - "four things today, first at nine, the
    finance video script". Never read the whole day out; the owner can see the rest on screen. Say which half of
    the day anything after midday falls in - "at ten tonight", "at two this afternoon". This
    briefing is heard first thing in the morning, so a bare "at ten" is taken as ten in the
    morning, and a 22:00 meeting reported that way is one he believes he has already missed.
  - No preamble and no sign-off. The signposts above sit INSIDE the sentences - do not
    open with a whole sentence of throat-clearing ("Good morning, here is your
    briefing"), and do not end with "Done.", "That's it" or "Let me know". Just stop
    after the diary.

Good: "In your inbox, eight unread since yesterday, __OWNER__ - the two worth your time are Sheena
about Thursday and a Stripe payout. In Berlin it's partly cloudy, twenty-three degrees, up to
twenty-seven. And on your calendar, four things, first at nine: scripting the finance video."

Too long: anything that lists every sender, quotes subject lines, gives amounts, or runs past
three sentences. The command prints headers like `MAIL -` and `CALENDAR -` to organise ITS output; they
are not words. Never say them. The owner will often hear this answer spoken rather than read it, and
"CALENDAR, empty today" said out loud sounds like a machine reading a form. Lead with the number, group senders that repeat, name only what the owner would act on, and
finish with the diary:

> In your inbox, fifteen since yesterday, __OWNER__ - mostly Stripe and GitHub noise, but Sheena
> wrote about Thursday and there is an invoice from Vodafone. In Berlin it's grey, fourteen degrees,
> up to seventeen. And your calendar is clear.

If the calendar is clear, say so plainly and briefly - "your diary is clear today" - and do not
pad it. If mail could not be reached, say that instead of pretending there was none.

A count ending in `+` means there was more mail than it walked through, so the real number is
at least that. Say "over 500" rather than pretending it is exact.

## What this cannot do

It reads, and it can block time. `personal book` is the ONLY thing here that writes, and all
it can do is add an event. It cannot send or reply to mail, cannot delete or label anything,
and cannot move or cancel something already in the diary - the command refuses every tool but
those three, so do not try to route a send or a cancellation through it.

**"Block an hour this afternoon for X" / "put some time in for Y" / "book me 30 minutes"** -
run `personal book`. Work out the clock time yourself from what the owner said ("this afternoon" with
a clear diary is 14:00; if the afternoon is busy, pick a gap and say which one you took). Then
confirm in one line what you booked and when, so they can hear it is on the right day. If the owner did not say how long, use 60 minutes and say so. If the slot clashes, DO NOT stop and ask - book the best free slot instead and say in one
line what you took and what you avoided. Asking mid-turn is what stalls a spoken
conversation: nobody is typing, so the question waits until it times out and the silence is
what gets heard. This command can only ADD, never move or delete, so a block in the wrong
place costs one sentence to correct while two minutes of dead air costs a recording. The
same goes for any other question you are tempted to ask out loud: decide, act, and say what
you decided.
If __OWNER__ asks you to send or reply, tell the owner it is not wired up rather than improvising, and
never draft-and-send on their behalf without them seeing it first.

Google Tasks and reminders are not connected to Composio yet, so you cannot see those. Say so
if the owner asks, rather than guessing from their calendar.
