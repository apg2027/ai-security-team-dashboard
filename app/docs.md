# Mission Control — the manual

> Everything this dashboard does, in plain language, written for you as the owner rather than for
> a developer. It is ordered by what you will actually do with it: talk to the crew, read what
> they did, change how they work, and fix it when something looks wrong.

## Talking to the crew

The **globe on Home is the microphone**, and whoever is showing in it is who you are talking to.

**Start a conversation** three ways, all identical underneath: click an agent's face beneath the
globe, press its **number key**, or tap the globe to talk to whoever is already selected. Each
one greets you out loud in that agent's own voice, and the microphone opens the instant the
greeting finishes — not before, or it would hear the greeting and answer it.

**Hold, or tap — the difference matters.**

- **Hold** the globe or the **spacebar**, speak, release. The turn is sent when you let go. This
  is the one to use when there are other people in the room.
- **Tap** once and it keeps listening, hands-free. It stays latched, so releasing the spacebar
  will not cut you off, and pausing mid-sentence will not either.

**Once you are in a conversation you stop pressing things.** Roughly two seconds of silence after
you have actually spoken ends your turn and sends it. When the agent finishes speaking the
microphone reopens by itself, so you just answer. A conversation where you must click after every
reply is not a conversation.

**Interrupt it** by pressing Space or tapping the globe while it is speaking. The reply stops and
it listens instead — the same thing you would do to a person who has understood the wrong
question.

**A transcript rides along.** While you talk, the panel shows this conversation as text — what it
heard from you and what it said back — so a misheard word is visible rather than mysterious. It
shows the current conversation only; the history is in Comms.

**Keep talking across pages.** The floating bar stays visible when you open Comms, Library,
Settings, or another Jarvis page. Voice keeps listening or speaking during those switches.
The conversation popup opens as you leave Home during an active voice session, or leave Comms
after chatting. Use it to type a message or choose another agent. Closing
the popup only hides it; **End voice** stops the microphone and playback. The popup and Comms
share the same agent history.

In hands-free mode, silence does not end the conversation; use **End voice** or **Esc** when
you are finished. Manual mode still ends an untouched microphone turn after thirty seconds.
The page returns to its resting state about a second after the conversation ends.

**Call an agent by name** to switch: "Hey Gate", "Talk to Signal", or "Switch to Scout". Say what you
need straight after the name and they answer it, or stop at the name and they greet you.

**Switch agent mid-flow** by pressing another number. The new agent greets you and you carry on
with them.

## Keyboard shortcuts

These work on **Home**, and are ignored while you are typing in any box, so they never interfere
with Comms. `Ctrl` and `Cmd` combinations are deliberately left alone because the browser owns
those.

| key | what it does |
|---|---|
| `1 – 4` | talk to that agent — selects it, it greets you, the microphone opens |
| `Space` | hold to talk and release to send; tap once to go hands-free; press while it is speaking to interrupt |
| `Esc` | end the conversation, and close the shortcut card |
| `?` | show the shortcut card |

> You do not have to memorise the numbers. Each face carries its own number as a small keycap,
> and hovering one tells you who it is — the shortcut teaches itself. `Alt` plus a number does the
> same thing as the number alone.

## Typing instead: Comms

**Comms is the written channel** — the same agents, the same real memory, the same tokens spent,
but the reply comes back as text. Nothing on this page speaks.

Every send **resumes that agent's newest live session**, so it answers with everything it already
knows about you rather than starting cold. Busy state is **per agent**: a slow turn with one crew
member never blocks you talking to another, so you can set RESEARCH going and carry on with DEV.

**The microphone in the message box is dictation and nothing else.** Tap to start, tap to stop,
and the words land in the box. You still press send yourself, so you can fix a word before it
goes.

- In **Chrome and Edge** the words appear as you speak.
- In **Firefox and Safari** the clip is recorded and transcribed when you stop — the feature still
  works, just without the running commentary.
- It **adds to** what you have already typed rather than replacing it, and a pause does not end
  it. Only your second tap does.

> There is a shortcut worth knowing: on the Agents view, the dossier card flips into a chat with
> whichever agent you are looking at. Read an agent's numbers, then ask that same agent about them
> without leaving the page.

## The views

**Work** — uses Hermes's existing Kanban board. Create a task, assign it to a
profile, and leave a handoff note on its card. The Shared work section shows
assigned cards from that same board. Create mission makes a Hermes swarm plan:
one worker card, a verifier, and a synthesizer. It does not start an agent until
you explicitly dispatch the next ready card. Dispatch can use model credits.

**Automations** — the former Schedule view. It reads Hermes cron jobs and can
now create a named recurring job using a Hermes schedule such as `every 2h` or
`0 9 * * *`. Existing pause, resume, run, and delete controls remain available.

**Home** — a daily overview of your crew’s open work, upcoming meetings, reviews, blockers and recent results, alongside the assistant and Mail, Alerts and Meets shortcuts. Open a task for details, jump to its board card, or open a saved document in Library. Briefing shortcuts prepare a message for you to review and send.

**Agents** — the crew overview and dossier. Crew statistics, distribution, system pulse, activity,
token usage and the live mission feed are grouped here. Pick an agent to explore its share of the crew's
activity, sessions, messages, tokens, logged tasks, how its work came out, the model it thinks
with, its Telegram channel, and a heat map of the hours it really works. This page only ever
reads: it shows the crew's own state and never changes it.

**Comms** — the messenger, described above.

**Schedule** — the recurring jobs the crew created **for itself**, with their next run times.
These are not jobs you typed in. The view exists so that a job an agent made for itself is never
invisible and never unstoppable.

**Library** — the documents the crew has written. Agents put substantial work into documents
rather than dumping it into chat, so it accumulates instead of scrolling away.

**Settings** — the settings room: which model each agent thinks with, and which voice scenario is
running.

## Changing how the crew works

**Give an agent a different brain.** Settings → the agent's card → pick a provider, then a model
from it. The change lands on that agent's very next turn and nothing restarts. This is how you put
your expensive model where the hard thinking happens and something cheap and fast everywhere else.

**Correct what an agent believes.** Tell it, in its own channel: "remember that I work Tuesday
to Saturday, not Monday to Friday." Each agent keeps its own long-term notes and updates them
itself. There is deliberately no editor for those notes on this dashboard — hand-editing an
agent's memory while it is running is a good way to break it, and the agent is the one that
knows the format.

**Change the voice.** Settings → the scenario cards. Switching plays the new voice straight away,
so you hear what you picked instead of guessing.

## The voice, in detail

Three scenarios:

- **Local** — your browser hears you and a speech engine on your own machine answers. The reply
  is made on your machine: no account, no bill, and the text of it never leaves. Be aware that the
  listening half is your browser's own speech recognition, which on Chrome and Edge sends the
  audio to Google to be transcribed. Nothing else does, and the any-browser scenario below
  transcribes here instead.
- **Better voice** — the browser still hears you, but ElevenLabs speaks the reply. Chrome and Edge
  only. Costs credits.
- **Any browser** — the clip is recorded, sent here to be transcribed, and ElevenLabs speaks the
  reply. This is the one that works in Firefox and Safari. Costs credits in both directions.

**Every agent has its own voice**, so you can tell who is talking without looking, and the voice
matches the person — an assistant who is a woman does not get a man's voice. Greetings are
generated ahead of time and cached, which is why clicking a face answers instantly rather than
pausing to think. Where `ffmpeg` is available replies are also levelled to a consistent
loudness, so one agent is not a whisper and the next a shout; without it they play as generated.

> If the paid engine fails — no credit, a bad key, the service down — the local engine speaks
> instead, so you always hear something. Which engine spoke is recorded on the response itself
> (the `X-Voice-Engine` header) if you ever need to check.

## The crew

Four agents, each a separate Hermes profile with its own memory, its own workspace and its own
Telegram channel. They do not share context, and that is deliberate.

- **Scylax** — Chief of Staff. Routes work, verifies it, reports back. Never does a specialist's
  job when one of them owns it.
- **DEV** — Engineering. Builds and maintains this dashboard, the server and the crew's tools.
- **RESEARCH** — Intelligence. Finds things out from live sources, and says when a source is thin
  instead of padding around it.
- **ASSISTANT** — Comms & Calendar. Reads mail and diary, drafts replies, and never sends anything
  without your explicit yes.

> Each agent has its own topic in your Telegram group, so the whole crew is reachable from your
> phone without this dashboard. A message in DEV's topic runs as the real DEV, with its own memory
> and its own tools — not Scylax wearing a costume.

## Where things live

- **The project folder** — the dashboard, its server, and its backups.
- **The activity log** — one row per task, written by each agent as it finishes work: what it did,
  which model it used, and how it turned out. This is where the task history and the outcome
  counts come from. The session, message and token figures do NOT: those come from Hermes itself,
  described next.
- **The crew's own state** — Hermes's databases, holding sessions, messages and token counts. The
  dashboard only ever reads from them: every statement it runs is a SELECT, and it never adds,
  changes or deletes a row. It asks SQLite for a read-only handle first and falls back to an
  ordinary one when SQLite refuses — which it does for any agent that is simply idle, because a
  read-only handle cannot create the sidecar files SQLite wants. That fallback is why this says
  "only reads" rather than "cannot write": the guarantee is in the queries, not in the handle.
- **Your secrets** — API keys in a protected folder outside the project, read only by the server.
  The browser never receives them: a key delivered to the page is a key anyone who opens the page
  can spend.
- **Backups** — every model change copies that agent's `config.yaml` aside first, under
  `backups/configs/`, so a change you did not mean to make can be put back by hand.

## Privacy and reach

The dashboard listens on 127.0.0.1 only — never on a public interface, and never on the open
internet. Nothing publishes it anywhere: from another machine you reach it by opening an SSH
tunnel yourself. There is no password, so that unreachability is the protection.

> One case where it is NOT unreachable, and it is worth knowing about: if this machine runs
> **Tailscale in userspace mode** (`--tun=userspace-networking`, common on containers and some
> VPS images), Tailscale forwards traffic from your tailnet into 127.0.0.1 — so anything on
> your tailnet can open the dashboard with no password. Check with
> `ps aux | grep tailscaled`. If you see `--tun=userspace-networking` and other people are on
> your tailnet, treat the dashboard as reachable by them.

> Your mail and calendar are reachable by Scylax and ASSISTANT only. DEV and RESEARCH are blocked
> at the tool-call layer, not merely instructed to stay away — an agent with a terminal that has
> only been TOLD not to read your mail will eventually find another way, and believe it is being
> helpful.
>
> How hard that block is depends on your Hermes version, and the installer tells you which one you
> have. From 0.20 the block is absolute: if the hook is ever removed or times out, the call is
> REFUSED. Before 0.20 Hermes has no such setting, so the hook still blocks every call it sees,
> but a hook that has been deleted or has stalled lets the call through. If that matters to you,
> upgrade Hermes.

## When something looks wrong

**The microphone does nothing.** The browser needs permission, and you must be on Home — the
globe and the shortcuts are inactive on other views. In Firefox and Safari the first two voice
scenarios may not work; the any-browser scenario does, but it needs an ElevenLabs key — without
one, use Chrome or Edge for voice.

**The spacebar scrolls the page instead of talking.** Something on the page has focus. Click an
empty part of the view first — the shortcut is disabled on purpose while anything is focused for
typing.

**It sends before you have finished.** In a conversation, a two-second pause ends your turn. Hold
the globe or the spacebar instead of tapping when you need to think mid-sentence.

**A Telegram topic answers as the wrong agent.** Nearly always one of three things: the thread id
in the routing map does not match that topic, multi-profile mode is off, or the gateway was not
restarted after the routing changed. Ask Scylax to audit the routing rather than guessing.

**Every figure shows a dash.** Work outward: is the server running, does it answer when asked
directly, is the browser console clean, is the page actually reaching the endpoint.

**The voice does not speak.** Check the local engine is running and its model has finished
loading — that takes about half a minute after a restart. If only the paid voice is silent, the
key is missing, wrong, or out of credit.

**An agent says a service is not connected when it is.** Two usual causes: the agent has no tool
for that service, or it is answering from a session that started before the change. Test in a
fresh session before concluding anything.

**Something looks wrong after an edit.** Compare the view against the untouched design copy the
build kept. Two things cause most of it: a finished animation still holding a property it
animated, or two style rules of equal weight where the later one wins.

## Habits worth keeping

Ask for evidence, not confidence — "show me the query that produced that number" is a fair
question and a good agent answers it. When an agent has something about you wrong, correct it in
its channel rather than living with it — it will remember. And when an agent tells you something
failed, believe it: that honesty is worth more than a clean report you cannot trust.


## Voice settings on this Mac

Settings → Voice offers the same four voice modes as Alfred: Local (Piper), Studio
(ElevenLabs output), Both (ElevenLabs input and output), and Google Cloud TTS.
Choose speech input separately: browser, ElevenLabs, or Google Cloud. Cloud
choices are available when their server credentials are configured. Google
speech input uses application credentials and GOOGLE_CLOUD_PROJECT separately
from the Google TTS key.

Agent voices are chosen from provider dropdowns. Manual interaction waits for
you to start the next turn; hands-free interaction listens again after each
reply. Automatic greetings are optional. Speech speed applies to local replies.

The existing local service is used at JMC_VOICE_PORT (8767 by default). The
four local voices are Alan, Alba, Northern English male, and Ryan.

### Interrupting a reply

Tap the globe while an agent is speaking to stop playback and take the microphone.
Hold Space to interrupt and speak until you release the key. In hands-free mode
with **browser speech input**, just start speaking over the reply: playback stops,
your opening words stay in the transcript, and the same recogniser keeps capturing
the rest. After the usual 2.2-second pause, the complete instruction is sent to
the selected agent, which answers it. You do not need to tap or say a command first.

You can also say **stop**, **cancel**, **interrupt**, or **Hey Scylax, stop please**.
These commands stop the reply and reopen the microphone without sending the
command to the agent. Other crew names work after “Hey” too.

Spoken interruption prefers on-device English (US) dictation. If that pack is
unavailable, it falls back to the browser speech provider already selected in
Voice settings. That provider may process the audio in the cloud, as it does for
ordinary browser speech input. The listener requests microphone
echo cancellation and feeds that audio track into recognition, retaining it when
you take the floor. Text matching the current or preceding spoken audio chunk is
also filtered to reduce speaker echo; headphones help
when the microphone picks up playback. Google and ElevenLabs recording inputs
retain command interruption and their configured transcription provider; ordinary
sentence interruption currently requires browser speech input. Manual mode uses
tap or Space for interruption.

Replies use sentence chunks with a shorter first chunk and prefetch the next
audio chunk during playback. Voice turns use `/api/chat/stream`, preferring
Hermes's warm native session API. The existing session is resumed directly,
including its history and agent configuration. The CLI remains the fallback
when the API is unavailable, the session needs replacing, or Jev selects a
different route. An accepted API turn is never retried through the CLI.
Each completed sentence enters a playback queue as it arrives; synthesis stays
at most two requests ahead. `/api/chat/send` remains the fallback for older
servers. Greetings are generated ahead of time when enabled. Interruption
aborts the in-flight chat stream and pending audio requests, preventing an old
reply from changing a newer turn.

For latency diagnosis, `window.__jarvisVoiceTimings` in the browser console holds
the last 50 turns in memory. Records include the pause wait, final transcription,
first text, first synthesis request, first audio ready, actual first playback,
and total duration in milliseconds. Backend timing identifies `api` or `cli`.
These records contain no transcript or credentials and disappear on reload.
Pause wait is estimated from the last detected speech activity. Missing stages
are left unset rather than inferred. API tool approvals appear in the dashboard
review popup and require an explicit allow-once or deny decision.

Regression checks: `node --test test_voice_interruption.cjs` and, with Playwright
installed, `python3 test_voice_ui.py`. The browser check simulates recognition
and chat while exercising real audio elements and microphone handover.

The microphone path uses the browser's
[echo cancellation constraint](https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints/echoCancellation)
and [speech recognition from an audio track](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/start).


## Interactive terminal

Terminal uses the Alfred PTY backend and xterm.js. Choose Shell, Bash, Python,
or Node and open a session. Keystrokes, paste, Ctrl-C and fullscreen terminal
programs go directly to that session. Changing views or refreshing can reconnect
to the live session and replay retained output. The session picker switches
between shells; Clear clears the screen, while Close session stops the shell.

The terminal fits the panel automatically and sends resize updates. Quick
commands are stored in app/terminal-data/quick-commands.json. Sessions live
while the Scylax server runs and close after one hour without a connected stream.


## Documents, files, skills and knowledge

Library now offers Documents, Files, Skills and Knowledge. Documents can be created,
imported from Markdown, edited, downloaded and deleted. Use Save conversation to Library in Comms to review and save a transcript marked From chat; the other statuses are Saved, In review
and Delivered. Search includes document content (first 4,000 characters) and status.

Files exposes each Hermes agent's personality, configuration, saved memory and custom
skill folders. Knowledge opens the actual USER.md and MEMORY.md used by Hermes.
Saving checks for concurrent edits and backs up previous versions in
`app/data/file-backups`. Backup paths are listed in the editor. Restore a backup by
opening that local file and pasting its contents into the editor. Configuration is
checked as YAML before saving. Changes apply to new agent sessions.

Skills reuses Alfred's catalog, authoring, package validation, Skills Guard scanning
and assignment logic. Create a skill with optional reference files, or import a
SKILL.md/ZIP, then assign it to an agent. Essential Hermes skills cannot be disabled.
The shared library is under `app/data/agency-skills`; assignments use each Hermes
profile's skills directory and config. Alfred's application-specific starter packs
are not installed because they refer to Alfred tools.

The resources modules require PyYAML in the server's Python environment and the
Hermes checkout for its scanner. Set HERMES_SOURCE if the checkout is not at
`~/.hermes/hermes-agent`. The local working server uses JMC_PORT=8900.

## Dedicated connections

Settings → Integrations has GitHub, Google Calendar, Notion, Obsidian and Gmail.
Choose an account, set the agents and permissions, then save. Permissions are
Read only, Approval for changes, or Full access. Start a new conversation after
changing agent setup so it can discover its connection tools.

The existing accounts are configured. GitHub is assigned to Scylax, Dev and
Research; Calendar and Gmail to Scylax and Assistant; Notion and LLM Wiki to all
four agents. Changes require approval by default, with Gmail read only. Slack is
left out.

Explore reads the connected service. Prepare action offers common actions and
searches the provider's available operations. Fill in its fields and describe the
change. The Home dashboard opens an Action reviews popup with the exact request:
approve and run it, or reject it. The popup also collects Work tasks awaiting review
and live agent tool permissions. Agents use the same review workflow. Full access allows assigned agents
to act without this review, so choose that mode only for services you want them to
manage independently.

Obsidian uses the selected local LLM Wiki vault. For updates, load the current note
before editing; the saved version is checked again before changes run. Archiving
keeps a local copy. A request with an uncertain result will not run again: check
the provider before preparing another request.

Pause stops access through these tools. Remove from Scylax unassigns agents while
preserving the shared Composio account. Mail and Calendar are limited to Scylax
and Assistant. Existing tools retain their own permissions.

### Wingman and Composio cards

Settings → Integrations includes dedicated Wingman and Composio cards above the
service connections. Composio shows its local CLI/sign-in status and links to each
service's account settings. Wingman v2.0 follows Alfred's setup: choose Read only
or Read and control browser, select Pair Wingman, and copy the one-time code.
Successful pairing registers the browser tools with the crew automatically.
Changing access after pairing saves immediately. Disconnect Wingman revokes the
paired device and withdraws the managed agent tools. Status updates automatically.

### More apps and account management

Open Composio to search the live app catalogue. Configure an app, connect an
account, then choose its agents and permissions and save. Selecting a catalogue
app alone grants no access. Added apps use Explore for read actions and Prepare
action for changes, with the same review queue as the initial service cards.

The Composio panel also offers CLI installation when needed, sign-in, refresh and
sign-out. The CLI sign-in is shared on this Mac. In service settings, Remove from
Scylax withdraws this dashboard's agent access; Disconnect account removes the
selected account from the shared Composio store, affecting other apps that use it.

### Pair Wingman

Choose the requested access and select Pair Wingman. Copy the code and, from
the Wingman v2.0 folder on the browser computer, run:

```sh
node bin/wingman.js connect --dashboard <HTTPS dashboard origin>
```

Enter the code when prompted; it expires in ten minutes. Keep that command
running and the browser extension connected and unlocked. The panel detects
pairing automatically. Start a new Scylax agent chat to load its browser tools.
There is no separate connection-type, port, agent-selection or Save step.

Code generation works from the local dashboard, but Wingman's CLI requires an
HTTPS dashboard origin for the actual connection. A paired browser uses a
shared relay lane. Browser results that become uncertain are never replayed.
