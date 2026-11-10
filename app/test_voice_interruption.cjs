/* Run: node --test test_voice_interruption.cjs. Browser/audio boundaries are fakes;
   the conversation, playback, recognition and gesture handlers are production code. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'script.js'), 'utf8');
const start = source.indexOf('const SR = window.SpeechRecognition');
const end = source.indexOf('/* ---------- 16. Comms', start);
assert.ok(start >= 0 && end > start, 'voice source block exists');

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function settle() {
  for (let i = 0; i < 25; i++) await Promise.resolve();
}

function recognitionEvent(parts, resultIndex = 0) {
  return {
    resultIndex,
    results: parts.map(([transcript, isFinal = false]) => {
      const result = [{ transcript }];
      result.isFinal = isFinal;
      return result;
    }),
  };
}

function environment(options = {}) {
  const recognitions = [], audios = [], utterances = [], requests = [], timers = new Map();
  const micRequests = [], streams = [];
  const streamParts = [];
  let streamWaiting;
  const pushStream = part => {
    if (streamWaiting) { const done = streamWaiting; streamWaiting = null; done(part); }
    else streamParts.push(part);
  };
  const globeEvents = {}, documentEvents = {};
  const globe = {
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    addEventListener(name, fn) { globeEvents[name] = fn; },
  };
  let timerId = 0, voiceRequests = 0, now = Date.now(), synthCancels = 0;
  class ClockDate extends Date { static now() { return now; } }
  class Recognition {
    constructor() {
      if (options.localRecognition !== false) this.processLocally = false;
      this.started = 0; this.aborted = false;
      recognitions.push(this);
    }
    start(track) { this.started++; this.startTrack = track; }
    stop() { this.onend?.(); }
    abort() { this.aborted = true; this.onend?.(); }
  }
  class Audio {
    constructor(src) { this.src = src; this.paused = false; audios.push(this); }
    play() { return Promise.resolve(); }
    pause() { this.paused = true; this.onpause?.(); }
  }
  const firstVoice = deferred();
  const navigator = options.micStream ? {
    mediaDevices: {
      getUserMedia(constraints) {
        micRequests.push(constraints);
        const track = {
          kind: 'audio', enabled: true, readyState: 'live', stops: 0,
          stop() { this.readyState = 'ended'; this.stops++; },
        };
        const stream = {
          track, getTracks: () => [track], getAudioTracks: () => [track],
          get active() { return track.readyState === 'live'; },
        };
        streams.push(stream);
        return Promise.resolve(stream);
      },
    },
  } : {};
  const context = vm.createContext({
    console, Blob, AbortController, URLSearchParams, TextDecoder, Audio, Date: ClockDate,
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    URL: { createObjectURL: () => 'blob:fixture', revokeObjectURL() {} },
    location: { search: '', hostname: '127.0.0.1' },
    navigator, performance: { now: () => Date.now() },
    window: {
      SpeechRecognition: Recognition, addEventListener() {},
      confirm: () => options.allowApproval === true,
      // Cancellation deliberately emits neither end nor error, as real browsers sometimes do.
      speechSynthesis: {
        cancel() { synthCancels++; }, getVoices: () => [],
        speak(utterance) { utterances.push(utterance); },
      },
    },
    document: {
      hidden: false, activeElement: { tagName: 'BODY' },
      body: { classList: globe.classList },
      querySelector: selector => selector === '.globe' ? globe : null,
      getElementById: () => null,
      addEventListener(name, fn) { documentEvents[name] = fn; },
    },
    setTimeout(fn, delay = 0) { timers.set(++timerId, { fn, delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    setInterval() { return ++timerId; }, clearInterval() {},
    fetch(url, init = {}) {
      requests.push({ url, init });
      if (url === '/api/chat/stream') {
        if (options.stream) return Promise.resolve({ ok: true, status: 200, body: { getReader: () => ({
          read: () => streamParts.length ? Promise.resolve(streamParts.shift()) : new Promise(done => { streamWaiting = done; }),
          releaseLock() {},
        }) } });
        return Promise.resolve({ status: 404 });
      }
      if (url === '/api/chat/send') {
        const message = JSON.parse(init.body).text;
        return Promise.resolve({ ok: true, text: async () => options.replyText || `Reply to ${message}.` });
      }
      if (url === '/api/chat/voice-approval' || url === '/api/voice/timing') return Promise.resolve({ ok: true });
      if (url === '/api/voice') {
        const requestNumber = ++voiceRequests;
        return Promise.resolve({
          ok: !options.failVoice, status: options.failVoice ? 503 : 200,
          blob: () => ((options.deferFirstVoice && requestNumber === 1) || (options.deferLaterVoice && requestNumber > 1))
            ? firstVoice.promise : Promise.resolve(new Blob(['fixture'], { type: 'audio/wav' })),
        });
      }
      throw Error('Unexpected request: ' + url);
    },
    agentCallIn: require('./agent-call.js'),
    HOME_AGENT: 'default', CREW: [{ key: 'default', name: 'Scylax', short: 'Scylax' }],
    CHAT_LOG: {}, homeAgentName: () => 'Scylax',
    VW: {}, vwDraw() {}, vwFromElement() {}, vwFromStream() {},
    vwStopMic() {
      context.VW.micStream?.getTracks().forEach(track => track.stop());
      context.VW.micStream = null;
    },
    vwStop() {},
    renderChatLog() {}, renderDossierChat() {}, esc: value => value,
  });
  vm.runInContext(source.slice(start, end) + `
    globalThis.voiceTest = {ptt, VS, VOICE, config: VOICE_CFG, send: pttSend,
      end: convoEnd, stop: voiceStop, browserSpeech: speakBrowser, tick: convoTick,
      silenceMs: convoSilenceMs,
      wakeStart, WAKE,
      get logs() {return CHAT_LOG;}};
  `, context, { filename: 'script.js:voice' });
  const state = context.voiceTest;
  Object.assign(state.config, { input_mode: options.inputMode || 'browser', interaction_mode: options.mode || 'hands_free' });
  function emit(name) {
    const event = { button: 0, code: 'Space', repeat: false, preventDefault() {} };
    (globeEvents[name] || documentEvents[name])(event);
  }
  return {
    state, recognitions, audios, utterances, requests, context, emit, micRequests, streams,
    get stream() { return streams[0]; },
    get synthCancels() { return synthCancels; },
    advanceClock(ms) { now += ms; },
    localListener: () => recognitions.find(rec => rec.processLocally === true && !rec.aborted && rec.onresult),
    resolveFirstVoice: () => firstVoice.resolve(new Blob(['fixture'], { type: 'audio/wav' })),
    streamEvent(kind, data) {
      pushStream({ done: false, value: Buffer.from(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`) });
    },
    finishStream() { pushStream({ done: true }); },
    async reply(text = 'first question') {
      state.ptt.convo = true;
      state.send(text);
      await settle();
      assert.equal(state.ptt.speaking, true, 'reply is speaking');
    },
    async runTimers(maxDelay = 500) {
      for (const [id, timer] of [...timers]) {
        if (timer.delay <= maxDelay) { timers.delete(id); timer.fn(); }
      }
      await settle();
    },
  };
}

test('streaming voice starts the first sentence before Hermes finishes the reply', async () => {
  const env = environment({ stream: true });
  env.state.send('What is happening?');
  await settle();
  env.streamEvent('delta', { text: 'The first sentence is ready. ' });
  await settle();
  assert.equal(env.state.ptt.speaking, true);
  assert.equal(env.requests.filter(request => request.url === '/api/voice').length, 1);
  assert.equal(env.requests.filter(request => request.url === '/api/chat/send').length, 0);
  env.streamEvent('delta', { text: 'The second sentence follows.' });
  await settle();
  assert.equal(env.requests.filter(request => request.url === '/api/voice').length, 2,
    'second sentence synthesis starts before the final reply');
  env.audios[0].onended();
  await settle();
  assert.equal(env.audios.length, 2, 'second sentence plays before completion');
  env.audios[1].onplaying();
  env.streamEvent('done', { reply: 'The first sentence is ready. The second sentence follows.' });
  env.finishStream();
  await settle();
  env.audios[1].onended();
  await settle();
  assert.equal(env.requests.filter(request => request.url === '/api/voice').length, 2);
  const timing = env.context.window.__jarvisVoiceTimings.at(-1);
  assert.equal(typeof timing.first_text_ms, 'number');
  assert.equal(typeof timing.first_playback_ms, 'number');
  assert.equal('text' in timing, false, 'timing records contain no transcript');
});

test('the silence wait follows how finished the words sound', () => {
  const { silenceMs } = environment().state;
  assert.equal(silenceMs('what is on my calendar today', true), 800, 'recogniser closed the phrase');
  assert.equal(silenceMs('what is on my calendar today?', false), 800, 'ends in punctuation');
  assert.equal(silenceMs('what is on my calendar today', false), 1400, 'still provisional');
  assert.equal(silenceMs('check my calendar and', true), 2200, 'trailing word means mid-thought');
  assert.equal(silenceMs('I want to.', false), 2200, 'punctuation does not hide a trailing word');
  assert.equal(silenceMs('', true), 2200, 'no transcript to judge');
});

test('provisional words wait longer than a closed phrase before sending', async () => {
  const env = environment();
  await env.reply();
  const listener = env.localListener();
  listener.onresult(recognitionEvent([['Check the timer tomorrow', false]]));
  env.advanceClock(1000);
  env.state.tick();
  await settle();
  assert.equal(env.requests.filter(request => request.url === '/api/chat/send').length, 1, 'provisional words wait longer');
  env.advanceClock(500);
  env.state.tick();
  await settle();
  const turns = env.requests.filter(request => request.url === '/api/chat/send');
  assert.equal(turns.length, 2, 'sent once the provisional wait has passed');
});

test('a tool phrase fills the silence once and stays out of the reply and answer timings', async () => {
  const env = environment({ stream: true });
  env.state.send('What is on today?');
  await settle();
  env.streamEvent('tool', { phrase: 'Checking your calendar.' });
  env.streamEvent('tool', { phrase: 'One moment.' });
  await settle();
  const voice = () => env.requests.filter(request => request.url === '/api/voice');
  assert.equal(voice().length, 1, 'only the first tool is announced');
  assert.equal(JSON.parse(voice()[0].init.body).text, 'Checking your calendar.');
  assert.equal(env.state.ptt.speaking, true, 'the phrase can be interrupted like any speech');
  env.audios[0].onplaying();
  assert.equal(env.context.window.__jarvisVoiceTimings, undefined);
  env.streamEvent('delta', { text: 'You have two meetings.' });
  await settle();
  env.audios[0].onended();
  await settle();
  assert.equal(env.state.VS.reply, 'You have two meetings.', 'the phrase is not shown as the reply');
  env.audios[1].onplaying();
  env.streamEvent('done', { reply: 'You have two meetings.' });
  env.finishStream();
  await settle();
  env.audios[1].onended();
  await settle();
  assert.equal(voice().length, 2, 'the answer is not spoken twice');
  const timing = env.context.window.__jarvisVoiceTimings.at(-1);
  assert.equal(typeof timing.tool_phrase_ms, 'number');
  assert.equal(typeof timing.first_playback_ms, 'number');
  const saved = env.requests.find(request => request.url === '/api/voice/timing');
  assert.ok(saved, 'the finished turn is saved');
  assert.equal(saved.init.body.includes('meetings'), false, 'no spoken words are saved');
});

test('a tool phrase is skipped when the model has already started talking', async () => {
  const env = environment({ stream: true });
  env.state.send('What is on today?');
  await settle();
  env.streamEvent('delta', { text: 'Let me look.' });
  env.streamEvent('tool', { phrase: 'Checking your calendar.' });
  await settle();
  const said = env.requests.filter(request => request.url === '/api/voice').map(request => JSON.parse(request.init.body).text);
  assert.deepEqual(said, ['Let me look.']);
});

async function desktopListener() {
  const env = environment({ localRecognition: false });
  env.context.CREW.push({ key: 'gate', name: 'Gate', short: 'Gate' });
  await env.reply();
  await env.runTimers();
  const listener = env.recognitions.find(rec => !rec.aborted && rec.onresult && !('processLocally' in rec));
  assert.ok(listener, 'the desktop web view listens during replies');
  return { env, listener };
}

test('the desktop web view ignores ordinary speech while an agent talks, because it can hear the speakers', async () => {
  const { env, listener } = await desktopListener();
  listener.onresult(recognitionEvent([['and here is the report you wanted', false]]));
  await settle();
  assert.equal(env.state.ptt.speaking, true);
  assert.equal(env.audios[0].paused, false);
  listener.onresult(recognitionEvent([['Watch the logs for errors', false]]));
  await settle();
  assert.equal(env.state.ptt.speaking, true, 'a sentence opening with a name is not a call');
  assert.equal(listener.startTrack, undefined, 'recognition uses its own microphone');
  assert.equal(env.micRequests.length, 0);
});

test('the desktop web view interrupts when another agent is called by name', async () => {
  const { env, listener } = await desktopListener();
  listener.onresult(recognitionEvent([['Hey Gate', false]]));
  await settle();
  assert.equal(env.state.ptt.speaking, false);
  assert.equal(env.state.ptt.listening, true, 'the same utterance keeps being heard');
  assert.equal(env.state.ptt.said, 'Hey Gate');
});

test('the desktop web view interrupts when another agent is called by name alone', async () => {
  const { env, listener } = await desktopListener();
  listener.onresult(recognitionEvent([['Gate', false]]));
  await settle();
  assert.equal(env.state.ptt.speaking, false);
  assert.equal(env.state.ptt.said, 'Gate');
});

test('the desktop web view still stops on command, and calling the current agent changes nothing', async () => {
  const { env, listener } = await desktopListener();
  listener.onresult(recognitionEvent([['Hey Scylax', false]]));
  await settle();
  assert.equal(env.state.ptt.speaking, true);
  listener.onresult(recognitionEvent([['stop', false]]));
  await settle();
  assert.equal(env.state.ptt.speaking, false);
});

test('always listen retries a single refusal without warning, and warns after refusals in a row', async () => {
  const env = environment();
  const { WAKE, wakeStart } = env.state;
  const refuse = () => {
    wakeStart();
    env.recognitions.at(-1).onerror({ error: 'not-allowed' });
  };
  refuse();
  assert.equal(WAKE.blocked, false, 'one refusal keeps listening alive');
  assert.equal(WAKE.rec, null);
  assert.ok(WAKE.retryAt > Date.now(), 'the next attempt waits a moment');
  assert.notEqual(env.state.VS.state, 'always listen needs microphone and speech access');
  wakeStart();
  const hearing = env.recognitions.at(-1);
  hearing.onresult(recognitionEvent([['something', false]]));
  assert.equal(WAKE.refused, 0, 'hearing speech proves access');
  refuse(); refuse();
  assert.equal(WAKE.blocked, false);
  refuse();
  assert.equal(WAKE.blocked, true, 'three in a row means access is off');
  assert.equal(env.state.VS.state, 'always listen needs microphone and speech access');
});

test('streamed speech limits synthesis ahead and preserves sentence order', async () => {
  const env = environment({ stream: true, deferLaterVoice: true });
  env.state.send('Explain');
  await settle();
  env.streamEvent('delta', { text: 'First sentence. Second sentence. Third sentence. Fourth sentence.' });
  await settle();
  const voiceRequests = () => env.requests.filter(request => request.url === '/api/voice');
  assert.equal(voiceRequests().length, 2, 'only current and next audio are synthesized');
  env.audios[0].onended();
  await settle();
  assert.equal(voiceRequests().length, 3);
  assert.equal(JSON.parse(voiceRequests()[2].init.body).text, 'Third sentence.');
  env.state.end('end');
  assert.equal(voiceRequests()[2].init.signal.aborted, true, 'interruption cancels prefetched audio');
});

test('native API action approval requires the explicit browser decision', async () => {
  for (const allowApproval of [false, true]) {
    const env = environment({ stream: true, allowApproval });
    env.state.send('A request');
    await settle();
    env.streamEvent('approval', { token: 'opaque-token', tool: 'shell', choices: ['once', 'deny'] });
    await settle();
    const decision = env.requests.find(request => request.url === '/api/chat/voice-approval');
    assert.equal(JSON.parse(decision.init.body).choice, allowApproval ? 'once' : 'deny');
    env.state.end('end');
  }
});

test('ending a streaming voice turn aborts chat generation and playback', async () => {
  const env = environment({ stream: true });
  env.state.send('Stop this turn');
  await settle();
  env.streamEvent('delta', { text: 'A reply has started. ' });
  await settle();
  const chat = env.requests.find(request => request.url === '/api/chat/stream');
  assert.equal(chat.init.signal.aborted, false);
  assert.equal(env.state.ptt.speaking, true);
  env.state.end('conversation ended');
  assert.equal(chat.init.signal.aborted, true);
  assert.equal(env.audios[0].paused, true);
  assert.equal(env.state.ptt.speaking, false);
});

test('tap interrupts a busy spoken reply and immediately opens a latched microphone', async () => {
  const env = environment();
  await env.reply();
  env.emit('mousedown');
  env.emit('mouseup');
  assert.equal(env.audios[0].paused, true, 'reply playback stopped');
  assert.equal(env.state.ptt.listening, true, 'microphone reopened during the same gesture');
  assert.equal(env.state.ptt.busy, false, 'interrupted reply no longer owns the floor');
  assert.equal(env.state.ptt.latched, true, 'tap keeps the microphone open');
  const microphone = env.state.ptt.rec;
  microphone.onend();
  assert.equal(env.state.ptt.listening, true, 'normal recognition timeout keeps listening');
  assert.equal(microphone.started, 2, 'recognition restarted');
  await settle();
  assert.equal(env.state.ptt.listening, true, 'old playback completion cannot close the mic');
});

test('Space interrupts a busy reply and opens the microphone until key release', async () => {
  const env = environment();
  await env.reply();
  env.emit('keydown');
  assert.equal(env.state.ptt.listening, true);
  assert.equal(env.state.ptt.busy, false);
  env.emit('keyup');
  assert.equal(env.state.ptt.listening, false);
});

test('tap interrupts while the first speech render is pending and aborts that request', async () => {
  const env = environment({ deferFirstVoice: true });
  await env.reply();
  assert.equal(env.audios.length, 0, 'synthesis has not produced audio yet');
  env.emit('mousedown');
  env.emit('mouseup');
  assert.equal(env.state.ptt.listening, true);
  const render = env.requests.find(request => request.url === '/api/voice');
  assert.equal(render.init.signal?.aborted, true, 'pending synthesis request cancelled');
  env.resolveFirstVoice();
  await settle();
  assert.equal(env.audios.length, 0, 'late audio cannot begin playing');
  assert.equal(env.state.ptt.listening, true);
});

test('interrupting playback cancels the prefetched next speech chunk', async () => {
  const env = environment({ deferLaterVoice: true, replyText:
    'This opening sentence is long enough to be rendered as the first separate speech chunk. ' +
    'The next sentence carries enough detail to require another independent synthesis request. ' +
    'There is more information here so that rendering can overlap with playback of the first sentence.' });
  await env.reply();
  const renders = env.requests.filter(request => request.url === '/api/voice');
  assert.equal(renders.length, 2, 'next chunk prefetched during current playback');
  env.emit('mousedown');
  env.emit('mouseup');
  assert.equal(renders[1].init.signal?.aborted, true, 'prefetched synthesis request cancelled');
  assert.equal(env.state.ptt.listening, true);
});

test('hands-free replies listen locally for named stop commands and resume listening', async () => {
  const env = environment();
  await env.reply();
  const listener = env.localListener();
  assert.ok(listener, 'local interruption recogniser is active during reply');
  assert.equal(listener.continuous, true);
  assert.equal(listener.interimResults, true);
  const result = [{ transcript: 'Hey Scylax stop please' }];
  result.isFinal = false;
  listener.onresult({ resultIndex: 0, results: [result] });
  await env.runTimers();
  assert.equal(env.audios[0].paused, true);
  assert.equal(listener.aborted, true, 'stop-command recogniser released');
  assert.equal(env.state.ptt.listening, true, 'conversation microphone reopened');
  assert.equal(env.state.ptt.latched, true);
  assert.equal(env.requests.filter(request => request.url === '/api/chat/send').length, 1,
    'stop command was consumed locally, without sending another agent request');
});

test('ordinary speech interrupts playback immediately and adopts the running recogniser without losing words', async () => {
  const env = environment();
  await env.reply();
  const listener = env.localListener();
  assert.ok(listener);
  const instancesBefore = env.recognitions.length;
  listener.onresult(recognitionEvent([['Actually make that Friday']]));
  assert.equal(env.audios[0].paused, true, 'speech takes the floor synchronously');
  assert.equal(env.state.ptt.speaking, false);
  assert.equal(env.state.ptt.listening, true);
  assert.equal(env.state.ptt.latched, true);
  assert.equal(env.state.ptt.rec, listener, 'ongoing capture keeps the same recognition instance');
  assert.equal(listener.aborted, false, 'handover does not abort speech being captured');
  assert.equal(listener.started, 1, 'recognition is not restarted during handover');
  assert.equal(env.recognitions.length, instancesBefore, 'no replacement recogniser created');
  assert.equal(env.state.ptt.said, 'Actually make that Friday', 'opening words preserved');
  assert.equal(env.state.VS.said, 'Actually make that Friday');
  await settle();
  assert.equal(env.state.ptt.listening, true, 'old playback completion leaves captured speech alone');
  assert.equal(env.state.ptt.said, 'Actually make that Friday');
});

test('barge-in interim revisions replace earlier words and final results accumulate exactly once', async () => {
  const env = environment();
  await env.reply();
  const listener = env.localListener();
  listener.onresult(recognitionEvent([['Actually make that']]));
  assert.equal(env.state.ptt.said, 'Actually make that');
  listener.onresult(recognitionEvent([['Actually make that Friday']]));
  assert.equal(env.state.ptt.said, 'Actually make that Friday', 'revised interim replaces earlier hypothesis');
  listener.onresult(recognitionEvent([['Actually make that Friday', true]]));
  listener.onresult(recognitionEvent([
    ['Actually make that Friday', true], ['at nine'],
  ], 1));
  assert.equal(env.state.ptt.said, 'Actually make that Friday at nine');
  listener.onresult(recognitionEvent([
    ['Actually make that Friday', true], ['at nine thirty', true],
  ], 1));
  listener.onresult(recognitionEvent([
    ['Actually make that Friday', true], ['at nine thirty', true], ['instead'],
  ], 2));
  assert.equal(env.state.ptt.said, 'Actually make that Friday at nine thirty instead');
  listener.onresult(recognitionEvent([
    ['Actually make that Friday', true], ['at nine thirty', true], ['instead', true],
  ], 2));
  assert.equal(env.state.ptt.said, 'Actually make that Friday at nine thirty instead');
  assert.equal(env.requests.filter(request => request.url === '/api/chat/send').length, 1,
    'interim and final recognition events do not submit the turn early');
});

test('a pause after spoken barge-in submits the complete utterance once and protects the next reply', async () => {
  const env = environment();
  await env.reply();
  const listener = env.localListener();
  listener.onresult(recognitionEvent([['Can you stop the timer tomorrow?', true]]));
  assert.equal(env.state.ptt.said, 'Can you stop the timer tomorrow?',
    'a sentence containing stop is a real request, not a stop command');
  env.advanceClock(2300);
  env.state.tick();
  env.state.tick();
  await settle();
  const turns = env.requests.filter(request => request.url === '/api/chat/send');
  assert.equal(turns.length, 2, 'silence submits exactly one subsequent turn');
  assert.equal(JSON.parse(turns[1].init.body).text, 'Can you stop the timer tomorrow?');
  assert.equal(env.state.ptt.busy, true, 'next reply retains ownership');
  assert.equal(env.state.ptt.speaking, true);
  assert.equal(env.state.ptt.listening, false);
  assert.equal(env.state.VS.reply, 'Reply to Can you stop the timer tomorrow?.');
  assert.equal(env.state.logs.default.at(-1).text, 'Reply to Can you stop the timer tomorrow?.', 'old completion cannot overwrite the next reply');
  assert.equal(env.audios.length, 2);
  assert.equal(env.audios[1].paused, false);
});

test('recognised playback echo does not barge in, while different user speech does', async () => {
  const env = environment({ replyText: 'The forecast for tomorrow is sunny with light wind.' });
  await env.reply();
  const listener = env.localListener();
  listener.onresult(recognitionEvent([['The forecast for tomorrow is sunny with light wind']]));
  assert.equal(env.audios[0].paused, false, 'whole spoken chunk recognised as echo');
  assert.equal(env.state.ptt.speaking, true);
  assert.equal(env.state.ptt.listening, false);
  listener.onresult(recognitionEvent([['forecast for tomorrow is sunny']]));
  assert.equal(env.audios[0].paused, false, 'partial spoken chunk recognised as echo');
  listener.onresult(recognitionEvent([['Actually check the forecast for Friday instead']]));
  assert.equal(env.audios[0].paused, true, 'different text interrupts despite shared words');
  assert.equal(env.state.ptt.said, 'Actually check the forecast for Friday instead');
  assert.equal(env.requests.filter(request => request.url === '/api/chat/send').length, 1,
    'echo and unsubmitted live speech created no agent requests');
});

test('echo results preceding barge-in are excluded from the adopted utterance', async () => {
  const env = environment({ replyText: 'The forecast for tomorrow is sunny with light wind.' });
  await env.reply();
  const listener = env.localListener();
  const echo = 'The forecast for tomorrow is sunny with light wind';
  listener.onresult(recognitionEvent([[echo, true]]));
  assert.equal(env.audios[0].paused, false);
  listener.onresult(recognitionEvent([[echo, true], ['Actually make that Friday']], 1));
  assert.equal(env.state.ptt.said, 'Actually make that Friday', 'prior final echo was not adopted');
  listener.onresult(recognitionEvent([[echo, true], ['Actually make that Friday morning', true]], 1));
  assert.equal(env.state.ptt.said, 'Actually make that Friday morning');
  env.advanceClock(2300);
  env.state.tick();
  await settle();
  const turns = env.requests.filter(request => request.url === '/api/chat/send');
  assert.equal(turns.length, 2);
  assert.equal(JSON.parse(turns[1].init.body).text, 'Actually make that Friday morning');
});

test('an adopted recogniser restart resets ignored echo indices while retaining finalized user text', async () => {
  const env = environment({ replyText: 'The forecast for tomorrow is sunny with light wind.' });
  await env.reply();
  const listener = env.localListener();
  const echo = 'The forecast for tomorrow is sunny with light wind';
  listener.onresult(recognitionEvent([[echo, true]]));
  listener.onresult(recognitionEvent([[echo, true], ['Actually make that Friday', true]], 1));
  assert.equal(env.state.ptt.said, 'Actually make that Friday');
  listener.onend();
  assert.equal(listener.started, 2, 'ongoing recognition restarts on normal timeout');
  assert.equal(env.state.ptt.listening, true);
  listener.onresult(recognitionEvent([['at nine']]));
  assert.equal(env.state.ptt.said, 'Actually make that Friday at nine',
    'new session index zero is user speech rather than an ignored echo slot');
  listener.onresult(recognitionEvent([['at nine thirty', true]]));
  assert.equal(env.state.ptt.said, 'Actually make that Friday at nine thirty');
  env.advanceClock(2300);
  env.state.tick();
  await settle();
  const turns = env.requests.filter(request => request.url === '/api/chat/send');
  assert.equal(turns.length, 2);
  assert.equal(JSON.parse(turns[1].init.body).text, 'Actually make that Friday at nine thirty');
});

test('repeated final recognition results at the same index never duplicate adopted words', async () => {
  const env = environment();
  await env.reply();
  const listener = env.localListener();
  const firstFinal = recognitionEvent([['Actually make that Friday', true]]);
  listener.onresult(firstFinal);
  assert.equal(env.state.ptt.said, 'Actually make that Friday');
  listener.onresult(firstFinal);
  assert.equal(env.state.ptt.said, 'Actually make that Friday', 'repeated final replaces its existing slot');
  const laterFinal = recognitionEvent([
    ['Actually make that Friday', true], ['at nine thirty', true],
  ], 1);
  listener.onresult(laterFinal);
  listener.onresult(laterFinal);
  assert.equal(env.state.ptt.said, 'Actually make that Friday at nine thirty');
});

test('late callbacks from a cancelled adopted recogniser cannot submit its abandoned utterance', async () => {
  const env = environment();
  await env.reply();
  const listener = env.localListener();
  listener.onresult(recognitionEvent([['Actually make that Friday']]));
  assert.equal(env.state.ptt.listening, true);
  const lateResult = listener.onresult;
  const lateEnd = listener.onend;
  env.state.end('conversation ended');
  assert.equal(env.state.ptt.convo, false);
  assert.equal(env.state.ptt.listening, false);
  lateResult(recognitionEvent([['Actually make that Friday morning', true]]));
  lateEnd();
  env.advanceClock(2300);
  env.state.tick();
  await env.runTimers();
  assert.equal(env.requests.filter(request => request.url === '/api/chat/send').length, 1,
    'abandoned speech was never sent as another agent turn');
  assert.equal(env.state.ptt.convo, false);
  assert.equal(env.state.ptt.listening, false);
  assert.equal(env.state.VS.said, '', 'late recognition cannot restore cancelled text');
});

test('mixed playback echo and user speech in one interim preserve only user words through revisions', async () => {
  const env = environment({ replyText: 'The forecast for tomorrow is sunny with light wind.' });
  await env.reply();
  const listener = env.localListener();
  const echo = 'The forecast for tomorrow is sunny with light wind';
  listener.onresult(recognitionEvent([[echo + ' actually check Friday instead']]));
  assert.equal(env.audios[0].paused, true);
  assert.equal(env.state.ptt.said, 'actually check Friday instead', 'leading echo removed on adoption');
  listener.onresult(recognitionEvent([[echo + ' actually check Friday morning instead']]));
  assert.equal(env.state.ptt.said, 'actually check Friday morning instead', 'revised interim remains free of echo');
  listener.onresult(recognitionEvent([[echo + ' actually check Friday morning instead', true]]));
  assert.equal(env.state.ptt.said, 'actually check Friday morning instead');
  env.advanceClock(2300);
  env.state.tick();
  await settle();
  const turns = env.requests.filter(request => request.url === '/api/chat/send');
  assert.equal(turns.length, 2);
  assert.equal(JSON.parse(turns[1].init.body).text, 'actually check Friday morning instead');
});

test('a real request sharing only the opening of playback retains its full words', async () => {
  const env = environment({ replyText: 'The forecast for tomorrow is sunny with light wind.' });
  await env.reply();
  const listener = env.localListener();
  listener.onresult(recognitionEvent([['The forecast for tomorrow is wrong']]));
  assert.equal(env.audios[0].paused, true);
  assert.equal(env.state.ptt.said, 'The forecast for tomorrow is wrong',
    'a shared opening does not make a different sentence into echo');
});

test('hands-free recognition requests acoustic echo cancellation and listens to that audio track', async () => {
  const env = environment({ micStream: true });
  await env.reply();
  assert.equal(env.micRequests.length, 1, 'one microphone stream requested for interruption');
  assert.deepEqual(JSON.parse(JSON.stringify(env.micRequests[0])), {
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const listener = env.localListener();
  assert.ok(listener);
  assert.equal(listener.startTrack, env.stream.track,
    'recognition consumes the processed track rather than a separate microphone');
  assert.equal(env.stream.track.readyState, 'live');
});

test('adopting spoken barge-in reuses the processed stream and releases it when the turn submits', async () => {
  const env = environment({ micStream: true });
  await env.reply();
  assert.equal(env.micRequests.length, 1);
  const listener = env.localListener();
  listener.onresult(recognitionEvent([['Actually make that Friday', true]]));
  await settle();
  assert.equal(listener.aborted, false);
  assert.equal(env.stream.track.readyState, 'live', 'handover preserves the live microphone track');
  assert.equal(env.context.VW.micStream, env.stream, 'meter shares the adopted capture stream');
  assert.equal(env.micRequests.length, 1, 'adoption opens no second microphone');
  listener.onend();
  assert.equal(listener.startTrack, env.stream.track, 'adopted recognition restarts on the same processed track');
  assert.equal(env.stream.track.readyState, 'live', 'normal capture timeout keeps its stream open');
  assert.equal(env.micRequests.length, 1, 'adopted restart needs no additional microphone stream');
  env.advanceClock(2300);
  env.state.tick();
  await settle();
  assert.equal(env.stream.track.readyState, 'ended', 'submitting the captured turn releases its microphone');
  const turns = env.requests.filter(request => request.url === '/api/chat/send');
  assert.equal(turns.length, 2);
  assert.equal(JSON.parse(turns[1].init.body).text, 'Actually make that Friday');
});

test('cancelling an adopted spoken turn releases its processed microphone stream', async () => {
  const env = environment({ micStream: true });
  await env.reply();
  assert.equal(env.micRequests.length, 1);
  const listener = env.localListener();
  listener.onresult(recognitionEvent([['Actually make that Friday']]));
  await settle();
  assert.equal(env.stream.track.readyState, 'live');
  env.state.end('conversation ended');
  await settle();
  assert.equal(env.stream.track.readyState, 'ended');
  assert.equal(env.state.ptt.listening, false);
  assert.equal(env.requests.filter(request => request.url === '/api/chat/send').length, 1);
});

test('a local interruption listener timeout releases its old microphone stream before restarting', async () => {
  const env = environment({ micStream: true });
  await env.reply();
  assert.equal(env.micRequests.length, 1);
  const listener = env.localListener();
  env.advanceClock(1500);
  listener.onend();
  assert.equal(env.stream.track.readyState, 'ended', 'ended recogniser releases its stream immediately');
  await env.runTimers();
  const replacement = env.localListener();
  assert.ok(replacement);
  assert.notEqual(replacement, listener);
  assert.equal(env.micRequests.length, 2);
  assert.equal(replacement.startTrack, env.streams[1].track);
  assert.equal(env.streams[1].track.readyState, 'live');
});

test('missing local speech language releases the processed interruption microphone', async () => {
  const env = environment({ micStream: true });
  await env.reply();
  assert.equal(env.micRequests.length, 1);
  const listener = env.localListener();
  listener.onerror({ error: 'language-not-supported' });
  await settle();
  assert.equal(env.stream.track.readyState, 'ended');
  assert.equal(env.localListener(), undefined);
  assert.equal(env.state.ptt.speaking, true, 'speech playback continues');
});

test('cloud transcription input retains explicit stop commands without adopting ordinary local speech', async () => {
  const env = environment({ inputMode: 'studio' });
  await env.reply();
  const listener = env.localListener();
  listener.onresult(recognitionEvent([['Actually make that Friday morning']]));
  assert.equal(env.audios[0].paused, false);
  assert.equal(env.state.ptt.speaking, true);
  assert.equal(env.state.ptt.listening, false);
  assert.equal(env.requests.filter(request => request.url === '/api/chat/send').length, 1);
});

test('manual mode does not open an interruption recogniser', async () => {
  const env = environment({ mode: 'manual' });
  await env.reply();
  assert.equal(env.localListener(), undefined);
  assert.equal(env.recognitions.filter(rec => rec.started > 0).length, 0);
});

test('a configured transcription provider never gains a browser interruption listener without local recognition', async () => {
  const env = environment({ localRecognition: false, inputMode: 'google' });
  await env.reply();
  await env.runTimers();
  assert.equal(env.recognitions.filter(rec => rec.started > 0).length, 0);
  assert.equal(env.state.ptt.speaking, true);
});

test('ending the conversation releases the local interruption listener', async () => {
  const env = environment();
  await env.reply();
  const listener = env.localListener();
  assert.ok(listener);
  env.state.end('conversation ended');
  await env.runTimers();
  assert.equal(listener.aborted, true);
  assert.equal(env.state.ptt.convo, false);
  assert.equal(env.state.ptt.listening, false);
  assert.equal(env.localListener(), undefined);
});

test('late synthesis from an interrupted reply cannot change a newer reply', async () => {
  const env = environment({ deferFirstVoice: true });
  await env.reply('first question');
  env.emit('mousedown');
  env.emit('mouseup');
  assert.equal(env.state.ptt.listening, true);
  env.state.ptt.said = 'second question';
  env.emit('mousedown');
  env.emit('mouseup');
  await settle();
  assert.equal(env.state.ptt.busy, true);
  assert.equal(env.state.ptt.speaking, true);
  const reply = env.state.VS.reply;
  const reveal = env.state.VOICE.reveal;
  env.resolveFirstVoice();
  await settle();
  assert.equal(env.state.ptt.busy, true, 'old finally cannot release the new reply');
  assert.equal(env.state.ptt.speaking, true, 'new reply keeps speaking');
  assert.equal(env.state.VS.reply, reply, 'old reply cannot overwrite the new reply');
  assert.equal(env.state.VOICE.reveal, reveal, 'old finally cannot remove the new reveal callback');
});

test('a completed hands-free reply hands back a latched microphone that survives recognition timeouts', async () => {
  const env = environment();
  await env.reply();
  env.audios[0].onended();
  await settle();
  assert.equal(env.state.ptt.busy, false);
  await env.runTimers();
  assert.equal(env.state.ptt.listening, true, 'microphone automatically reopened');
  assert.equal(env.state.ptt.latched, true, 'automatic turn stays open through pauses');
  const microphone = env.state.ptt.rec;
  microphone.onend();
  assert.equal(env.state.ptt.listening, true);
  assert.equal(microphone.started, 2, 'automatic turn recogniser restarted');
});

test('local interruption recognition restarts after no-speech and a normal timeout', async () => {
  const env = environment();
  await env.reply();
  const listener = env.localListener();
  listener.onerror({ error: 'no-speech' });
  assert.equal(listener.aborted, false, 'no-speech is a recoverable pause');
  env.advanceClock(1500);
  listener.onend();
  await env.runTimers();
  const restarted = env.localListener();
  assert.ok(restarted);
  assert.notEqual(restarted, listener);
  assert.equal(restarted.started, 1);
  assert.equal(env.audios[0].paused, false);
  assert.equal(env.state.ptt.speaking, true);
});

test('healthy local recognition timeouts do not exhaust the immediate restart budget', async () => {
  const env = environment();
  await env.reply();
  for (let i = 0; i < 6; i++) {
    const listener = env.localListener();
    assert.ok(listener, `listener remains available after timeout ${i}`);
    env.advanceClock(1500);
    listener.onend();
    await env.runTimers();
  }
  assert.ok(env.localListener(), 'long replies keep their stop listener');
  assert.equal(env.state.ptt.speaking, true);
});

test('immediately ending local recognition has a bounded restart budget', async () => {
  const env = environment();
  await env.reply();
  for (let i = 0; i < 4; i++) {
    const listener = env.localListener();
    assert.ok(listener, `listener attempt ${i} exists`);
    listener.onend();
    await env.runTimers();
  }
  assert.equal(env.localListener(), undefined, 'broken recognition stops retrying');
  assert.equal(env.recognitions.filter(rec => rec.started > 0).length, 4,
    'initial attempt plus at most three immediate retries');
  assert.equal(env.state.ptt.speaking, true, 'listener failure does not stop playback');
  env.emit('mousedown');
  env.emit('mouseup');
  assert.equal(env.state.ptt.listening, true, 'tap remains usable');
});

test('a missing local recognition language switches browser dictation to the configured provider', async () => {
  const env = environment();
  await env.reply();
  const listener = env.localListener();
  listener.onerror({ error: 'language-not-supported' });
  await env.runTimers();
  assert.equal(listener.aborted, true);
  assert.equal(env.localListener(), undefined);
  assert.equal(env.recognitions.filter(rec => rec.started > 0).length, 2,
    'full sentence dictation uses the provider already selected in browser input settings');
  assert.ok(env.recognitions.find(rec => rec.processLocally === false && rec.quality === 'dictation'));
  assert.equal(env.audios[0].paused, false);
  assert.equal(env.state.ptt.speaking, true);
});

test('browser speech input falls back to its configured transcription provider when local dictation is unavailable', async () => {
  const env = environment();
  await env.reply();
  const local = env.localListener();
  local.onerror({ error: 'language-not-supported' });
  await env.runTimers();
  const dictation = env.recognitions.find(rec => rec.processLocally === false && rec.quality === 'dictation');
  assert.ok(dictation, 'uses the configured browser provider for full speech');
  assert.equal(dictation.started, 1);
  const event = recognitionEvent([['Actually use Friday instead']]);
  dictation.onresult(event);
  assert.equal(env.audios[0].paused, true);
  assert.equal(env.state.ptt.rec, dictation, 'transfers the same browser recogniser');
  assert.equal(env.state.ptt.said, 'Actually use Friday instead');
  assert.equal(env.state.ptt.listening, true);
});

test('cancelling browser speech settles its promise even when the browser emits no end event', async () => {
  const env = environment();
  let completed = false;
  const speech = env.state.browserSpeech('Browser fallback speech.');
  speech.then(() => { completed = true; });
  await settle();
  assert.equal(env.utterances.length, 1);
  assert.equal(completed, false, 'speech is still playing');
  const cancelsBefore = env.synthCancels;
  env.state.stop();
  await settle();
  assert.equal(env.synthCancels, cancelsBefore + 1);
  assert.equal(completed, true, 'cancel resolves the speech promise without onend/onerror');
});

test('tap interrupts the browser fallback and releases its microphone immediately', async () => {
  const env = environment({ failVoice: true });
  await env.reply();
  assert.equal(env.audios.length, 0);
  assert.equal(env.utterances.length, 1, 'failed TTS switched to browser speech');
  env.emit('mousedown');
  env.emit('mouseup');
  await settle();
  assert.equal(env.state.ptt.listening, true);
  assert.equal(env.state.ptt.latched, true);
  assert.equal(env.state.ptt.busy, false);
});
