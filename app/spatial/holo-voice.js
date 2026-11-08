/* scripts/holo-voice.js */
/* SCYLAX Holo, the voice line.

   One turn of a spoken conversation with an agent, over the same endpoints the Presence page uses,
   so there is only ever one voice stack in the product:

     listen   modes 1 and 2 use the browser's own recogniser; mode 3 records here and posts the clip
              to /api/transcribe
     think    POST /api/chat {agent, text, channel:'holo'} is the real turn, the same one the chat
              dock and Presence send
     speak    POST /api/voice {agent, text} returns audio, played back here

   A line is a conversation, not a single turn. Tapping an agent opens it: the agent greets you in
   its own voice, listens, answers, and listens again, until you hang up. The greeting is written
   here rather than asked of the model, so it arrives the instant you tap.

   The caller gets told what is happening through hooks rather than being handed the DOM, so the
   orbit, and anything after it, can draw the state however it likes.

   window.__olvVoice = { start, say, stop, config, talking, listening, greeting } */
(function () {
  'use strict';

  var cfgPromise = null;
  var L = null;                       /* the line that is open, if any */

  function config(force) {
    if (!cfgPromise || force) cfgPromise = SPX.fetch('/api/voice/config').then(function (r) { return r.json(); }).catch(function () { return null; });
    return cfgPromise;
  }

  function usesStudioInput(cfg) { return cfg && (cfg.input_mode === 'studio' || cfg.input_mode === 'google'); }

  /* why the microphone cannot be used, in a sentence, or '' when it can */
  function micBlock(cfg) {
    if (!cfg || !cfg.ok) return 'The voice settings could not be read.';
    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      return 'The microphone needs a secure connection. Open the dashboard over https.';
    }
    if (usesStudioInput(cfg)) {
      if (cfg.input_mode === 'studio' && !cfg.el_key_present) return 'Studio listening needs an ElevenLabs key in Voice settings.';
      if (cfg.input_mode === 'google' && !cfg.google_stt_ready) return 'Google Speech-to-Text is not configured for this environment. Choose browser recognition or ask an administrator to configure it.';
      if (!window.MediaRecorder) return 'This browser cannot record audio. Switch to browser listening in Voice settings.';
      return '';
    }
    if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) {
       return 'This browser does not transcribe speech. Use Chrome or Edge, or choose Google or Studio transcription in Voice settings.';
    }
    return '';
  }

  function tell(name, detail) { if (L && L.on && L.on.state) L.on.state(name, detail || ''); }

  /* The greeting is the doorbell, so it has to be instant. The backend speaks each agent's line
     once and keeps the audio on disk, which is the difference between twenty milliseconds and the
     five seconds this machine needs to say a sentence it has never said before. */
  function greetingText(code) {
    return SPX.fetch('/api/greeting/text?agent=' + encodeURIComponent(code))
      .then(function (r) { return r.json(); })
      .then(function (d) { return (d && d.text) || ''; })
      .catch(function () { return ''; });
  }
  function greetingAudio(mine, code) {
    return SPX.fetch('/api/greeting?agent=' + encodeURIComponent(code))
      .then(function (r) { if (!r.ok) return null; engineOf(mine, r); return r.blob(); })
      .catch(function () { return null; });
  }

  /* ---- speak ------------------------------------------------------------------------------------ */
  function plain(text) {
    return String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
  }
  var ABBRS = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'vs', 'etc', 'eg', 'ie', 'al', 'st', 'inc', 'ltd', 'corp', 'co', 'no']);
  function sentenceBoundary(raw) {
    var stripped = String(raw || '').replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/[*_`#>]/g, '');
    var re = /([.!?…]+)(?=\s|$)/g;
    var match;
    while ((match = re.exec(stripped)) !== null) {
      var punc = match[1], puncIdx = match.index, endIdx = puncIdx + punc.length;
      if (/\.{2,}/.test(punc) || punc.includes('…')) continue;
      if (puncIdx > 0 && (stripped[puncIdx - 1] === '.' || stripped[puncIdx - 1] === '…')) continue;
      if (endIdx < stripped.length && (stripped[endIdx] === '.' || stripped[endIdx] === '…')) continue;
      if (punc === '.' && puncIdx > 0 && /\d/.test(stripped[puncIdx - 1])) {
        if (endIdx === stripped.length) continue; // A streamed decimal may continue in the next delta.
        var prefix = stripped.slice(0, puncIdx).trim();
        if (/^\d+$/.test(prefix)) continue;
        if (endIdx < stripped.length && /\d/.test(stripped[endIdx])) continue;
      }
      if (punc === '.') {
        if (endIdx === stripped.length && /(?:https?:\/\/|www\.)\S*$/.test(stripped.slice(0, endIdx))) continue;
        var before = stripped.slice(0, puncIdx), wordMatch = before.match(/([a-zA-Z]+)$/);
        if (wordMatch) {
          var word = wordMatch[1].toLowerCase();
          if (ABBRS.has(word) || (word.length === 1 && !/^[ai]$/i.test(word))) continue;
        }
        if (/(?:e\.g|i\.e)$/i.test(before)) continue;
      }
      var candidate = plain(stripped.slice(0, endIdx));
      if (candidate && candidate.length <= 240) return candidate;
    }

    // Bound first-speech wait for a long opening without punctuation
    var fenceCount = (String(raw || '').match(/```/g) || []).length;
    if (fenceCount % 2 === 1) return null;

    if (stripped.length >= 80) {
      var clauseMatch = stripped.slice(0, 105).match(/^([\s\S]{60,100}?)([,;:])\s/);
      if (clauseMatch) {
        var candidate = plain(clauseMatch[1] + clauseMatch[2]);
        if (candidate && !/\d\.$/.test(candidate) && candidate.length <= 240) return candidate;
      }
      var windowText = stripped.slice(0, 101);
      var lastSpace = windowText.lastIndexOf(' ');
      if (lastSpace >= 70) {
        var candidate = plain(stripped.slice(0, lastSpace));
        if (candidate && !/\d\.$/.test(candidate) && candidate.length <= 240) return candidate;
      }
      var nextSpace = stripped.indexOf(' ', 100);
      if (nextSpace !== -1 && nextSpace <= 125) {
        var candidate = plain(stripped.slice(0, nextSpace));
        if (candidate && !/\d\.$/.test(candidate) && candidate.length <= 240) return candidate;
      }
    }
    return null;
  }
  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }

  /* ---- stop command and spoken interruption ---------------------------------------------------- */
  function stopCommand(text, agentCode) {
    var value = String(text || '').toLowerCase().replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim();
    var agents = (typeof roster === 'function' ? roster() : (window.NX && typeof window.NX.roster === 'function' ? window.NX.roster() : [])) || [];
    var names = [];
    agents.forEach(function (agent) {
      if (agent && agent.short) names.push(agent.short);
      if (agent && agent.name) names.push(agent.name);
    });
    if (agentCode) names.push(agentCode);
    names.push('alfred');
    var aliases = names.map(function (name) {
      return String(name || '').trim().toLowerCase().replace(/[_]+/g, ' ').replace(/\s+/g, ' ');
    }).filter(Boolean);
    aliases = Array.from(new Set(aliases)).sort(function (a, b) { return b.length - a.length; });
    var namedPrefix = aliases.find(function (name) {
      return value.startsWith('hey ' + name + ' ');
    });
    if (namedPrefix) {
      value = value.slice(namedPrefix.length + 4).trim();
    }
    return /^(?:please\s+)?(stop|cancel|interrupt)(?:\s+\1)?(?:\s+(?:now|please))?$/.test(value);
  }

  function handsFreeEnabled(mine) {
    return Boolean(mine && mine.voiceSession && mine.cfg && mine.cfg.interaction_mode === 'hands_free');
  }

  function stopInterruptRecognition(mine) {
    if (!mine) return;
    clearTimeout(mine.interruptTimer);
    mine.interruptTimer = null;
    if (!mine.interruptRec) return;
    var rec = mine.interruptRec;
    mine.interruptRec = null;
    rec.onend = rec.onresult = rec.onerror = null;
    try { rec.abort(); } catch (err) { /* already stopped */ }
  }

  function stopPlayback(mine) {
    if (!mine) return;
    stopInterruptRecognition(mine);
    clearTimeout(mine.listenTimer);
    mine.interrupted = true;
    mine.speaking = false;
    mine.responseActive = false;
    mine.greetingActive = false;
    mine.epoch = (mine.epoch || 0) + 1;
    mine.voiceTurn = (mine.voiceTurn || 0) + 1;
    if (mine.audio) {
      try { mine.audio.pause(); mine.audio.src = ''; } catch (e) { /* gone */ }
      mine.audio = null;
    }
    if (mine.audioRequests) {
      mine.audioRequests.forEach(function (request) { request.abort(); });
      mine.audioRequests.clear();
    }
    mine.pending = null;
    if (mine.chatAbort) {
      try { mine.chatAbort.abort(); } catch (e) { /* gone */ }
      mine.chatAbort = null;
    }
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch (e) { /* quiet */ }
    }
  }

  function watchSpokenInterrupt(audio, mine) {
    if (!L || L !== mine || !handsFreeEnabled(mine) || mine.interruptRec || mine.interruptTimer || mine.rec || mine.media) return;
    var epoch = mine.epoch;
    var active = function () {
      return L === mine && mine.epoch === epoch && !mine.interrupted && (mine.responseActive || mine.greetingActive);
    };
    if (!active()) return;
    var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return;
    var rec;
    try {
      rec = new Recognition();
    } catch (e) {
      return;
    }
    // Setting an unknown JS property would appear successful while still using cloud recognition.
    if (!('processLocally' in rec)) return;
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true; // Chrome can deliver local commands only as non-final results.
    rec.quality = 'command';
    rec.processLocally = true;
    if (!rec.processLocally) {
      // Unsupported processLocally must never silently use cloud stop recognition
      return;
    }
    mine.interruptRec = rec;
    var startedAt = now();
    rec.onresult = function (event) {
      if (!active() || mine.interruptRec !== rec) return;
      var results = event && event.results;
      if (!results) return;
      for (var i = event.resultIndex || 0; i < results.length; i += 1) {
        var item = results[i];
        if (!item) continue;
        var transcript = item[0] && item[0].transcript;
        if (!stopCommand(transcript, mine.code)) continue;
        var resume = mine.loop && !document.hidden;
        stopPlayback(mine);
        var stoppedEpoch = mine.epoch;
        tell('idle');
        if (resume && L === mine) {
          clearTimeout(mine.listenTimer);
          mine.listenTimer = setTimeout(function () {
            if (L !== mine || mine.epoch !== stoppedEpoch) return;
            mine.interrupted = false;
            if (!busySpeech(mine) && !document.hidden) listen(mine.code);
          }, 500);
        } else {
          stop();
        }
        return;
      }
    };
    rec.onerror = function (event) {
      if (mine.interruptRec === rec && (!event || event.error !== 'no-speech')) {
        stopInterruptRecognition(mine);
      }
    };
    rec.onend = function () {
      if (mine.interruptRec === rec) {
        mine.interruptRec = null;
        rec.onend = rec.onresult = rec.onerror = null;
        // Normal recognition timeouts must not exhaust the retry budget on long replies.
        if (active() && now() - startedAt >= 1000) mine.interruptRestarts = 0;
        if (active() && (mine.interruptRestarts || 0) < 3) {
          mine.interruptRestarts = (mine.interruptRestarts || 0) + 1;
          mine.interruptTimer = setTimeout(function () {
            mine.interruptTimer = null;
            if (active()) watchSpokenInterrupt(null, mine);
          }, 100);
        }
      }
    };
    try { rec.start(); } catch (err) { stopInterruptRecognition(mine); }
  }

  function play(mine, blob) {
    if (!L || L !== mine || mine.interrupted || !blob || !/audio/.test(blob.type)) return Promise.resolve();
    tell('speaking', mine.engine || '');
    if (mine.mark && !mine.mark.told) {
      mine.mark.told = true;
      if (mine.on.timing) mine.on.timing({ think: Math.round(mine.mark.think), voice: Math.round(now() - mine.mark.from), engine: mine.engine || '', turnRow: mine.mark.turnRow });
    }
    return new Promise(function (done) {
      var audio = new Audio(URL.createObjectURL(blob));
      mine.audio = audio;
      var settled = false;
      var end = function () {
        if (settled) return;
        settled = true;
        URL.revokeObjectURL(audio.src);
        if (mine.audio === audio) mine.audio = null;
        done();
      };
      audio.onended = end; audio.onerror = end; audio.onpause = end;
      audio.play().catch(end);              /* autoplay blocked: do not stall the turn */
      watchSpokenInterrupt(audio, mine);
    });
  }
  /* which engine actually spoke, so a listener always knows what they are hearing */
  function engineOf(mine, r) { var e = r.headers.get('X-Voice-Engine'); if (e && L === mine) mine.engine = e; }
  function fetchSpeech(mine, code, text) {
    var stop = new AbortController();
    mine.pending = stop;
    mine.audioRequests.add(stop);
    return SPX.fetch('/api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: stop.signal, body: JSON.stringify({ agent: code, text: text }) })
      .then(function (r) {
        if (!r.ok) return r.json().catch(function () { return {}; }).then(function (d) { throw new Error(d.error || 'the voice service refused'); });
        engineOf(mine, r);
        return r.blob();
      }).finally(function () {
        mine.audioRequests.delete(stop);
        if (mine.pending === stop) mine.pending = null;
      });
  }
  /* This machine makes speech at about one and a third times real time, plus a second of setup on
     every request, so waiting for a whole answer to be made before any of it is heard costs fifteen
     seconds on a long one. The answer is cut into pieces, the first one short: the voice starts
     after that piece alone, and the next is being made while this one plays. */
  var FIRST = 40, REST = 190;
  function pieces(text) {
    var sentences = String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
    var out = [], buf = '';
    sentences.forEach(function (one) {
      var limit = out.length ? REST : FIRST;
      if (!buf) buf = one;
      else if ((buf + ' ' + one).length <= limit) buf += ' ' + one;
      else { out.push(buf); buf = one; }
      if (buf.length >= limit) { out.push(buf); buf = ''; }
    });
    if (buf) out.push(buf);
    return out.filter(Boolean).slice(0, 40);
  }
  function speak(code, text) {
    var mine = L;
    var said = plain(text).slice(0, 1200);
    if (!said || mine.interrupted) return Promise.resolve();
    var turn = ++mine.voiceTurn;
    mine.speaking = true;
    var parts = pieces(said);
    var next = fetchSpeech(mine, code, parts[0]);
    var step = function (i) {
      if (!L || L !== mine || mine.interrupted || mine.voiceTurn !== turn || i >= parts.length) {
        if (mine.voiceTurn === turn) mine.speaking = false;
        return Promise.resolve();
      }
      return next.then(function (blob) {
        if (!L || L !== mine || mine.interrupted || mine.voiceTurn !== turn) {
          if (mine.voiceTurn === turn) mine.speaking = false;
          return;
        }
        next = i + 1 < parts.length ? fetchSpeech(mine, code, parts[i + 1]).catch(function () { return null; }) : Promise.resolve(null);
        return play(mine, blob).then(function () {
          if (!L || L !== mine || mine.interrupted || mine.voiceTurn !== turn) {
            if (mine.voiceTurn === turn) mine.speaking = false;
            return;
          }
          return step(i + 1);
        });
      }, function (err) {
        if (err && err.name === 'AbortError') {
          if (mine.voiceTurn === turn) mine.speaking = false;
          return;
        }
        if (i !== 0 || L !== mine || mine.interrupted || mine.voiceTurn !== turn) {
          if (mine.voiceTurn === turn) mine.speaking = false;
          return;
        }
        /* the machine has no voice: the browser's own speaks the whole reply instead */
        return browserSpeak(mine, said).then(function (spoke) {
          if (mine.voiceTurn === turn) mine.speaking = false;
          if (spoke || L !== mine || mine.interrupted || mine.voiceTurn !== turn) return;
          if (L.on.error) L.on.error(err.message || 'the reply could not be spoken');
        });
      });
    };
    return step(0).finally(function () {
      if (mine && mine.voiceTurn === turn) mine.speaking = false;
    });
  }
  function browserSpeak(mine, text) {
    return new Promise(function (resolve) {
      var synth = window.speechSynthesis;
      var Utterance = window.SpeechSynthesisUtterance || (typeof SpeechSynthesisUtterance !== 'undefined' ? SpeechSynthesisUtterance : null);
      if (!synth || !Utterance || mine.interrupted) { resolve(false); return; }
      var turn = mine.voiceTurn;
      var u = new Utterance(text);
      var settled = false;
      var done = function () {
        if (settled) return;
        settled = true;
        clearInterval(watch);
        resolve(true);
      };
      u.onend = done; u.onerror = done;
      var watch = setInterval(function () {
        if (L !== mine || mine.interrupted || mine.voiceTurn !== turn) {
          clearInterval(watch);
          try { synth.cancel(); } catch (e) { /* quiet */ }
          done();
          return;
        }
        if (!synth.speaking && !synth.pending) {
          clearInterval(watch);
          done();
        }
      }, 250);
      try { synth.cancel(); synth.speak(u); watchSpokenInterrupt(null, mine); }
      catch (e) { clearInterval(watch); resolve(false); }
    });
  }

  /* ---- think ------------------------------------------------------------------------------------ */
  async function answer(code, text) {
    var mine = L;
    mine.epoch = (mine.epoch || 0) + 1;
    var runEpoch = mine.epoch;
    mine.responseActive = true;
    mine.interruptRestarts = 0;
    tell('thinking');
    if (mine.on.heard) mine.on.heard(text);
    if (L !== mine || mine.epoch !== runEpoch) return;
    /* a turn is two waits, and they have nothing to do with each other: the agent working out what
       to say, and this machine turning that into sound. Timed apart, because only the second one
       changes when the engine does. */
    var asked = now(), reply = '', firstRaw = '', firstSpeech = null, turnRow = null;
    function ensureTurnRow(text) {
      if (!turnRow && mine.on.turnStart) turnRow = mine.on.turnStart(text || '');
      return turnRow;
    }
    mine.mark = null;
    var controller = new AbortController(), reader = null;
    mine.chatAbort = controller;
    watchSpokenInterrupt(null, mine);
    try {
      var requestBody = await window.AlfredChatRequests.prepare({ agent: code, text: text });
      var response = await SPX.fetch('/api/chat/stream', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody), signal: controller.signal
      });
      if (response.status === 404 || response.status === 405) {
        // An older backend did not begin a turn, so this fallback cannot duplicate work.
        var old = await SPX.post('/api/chat', { ...requestBody, channel: 'holo' });
        if (L !== mine || mine.epoch !== runEpoch) return;
        if (old && old.busy) { if (mine.chatAbort === controller) mine.chatAbort = null; if (mine.on.said) mine.on.said('That agent is still answering an earlier message.'); again(mine); return; }
        if (!old || !old.ok) { if (mine.chatAbort === controller) mine.chatAbort = null; if (mine.on.error) mine.on.error((old && old.error) || 'no answer came back'); again(mine); return; }
        reply = old.reply || '';
      } else if (!response.ok || !response.body) {
        if (L !== mine || mine.epoch !== runEpoch) return;
        var detail = '';
        try { detail = (await response.json()).error || ''; } catch (err) { /* no JSON body */ }
        throw new Error(detail || 'the agent could not complete this turn');
      } else {
        reader = response.body.getReader();
        var decoder = new TextDecoder();
        var buffer = '', partial = '', completed = null;
        var consume = async function (frame) {
          if (!L || L !== mine || mine.epoch !== runEpoch) return;
          var event = frame.match(/^event: (.+)$/m);
          var data = frame.match(/^data: (.+)$/m);
          if (!event || !data) return;
          var item = JSON.parse(data[1]);
          if (event[1] === 'delta') {
            partial += item.text || '';
            if (!firstSpeech && !mine.interrupted && mine.epoch === runEpoch) {
              var sentence = sentenceBoundary(partial);
              if (sentence) {
                firstRaw = sentence;
                mine.mark = { think: now() - asked, from: now(), told: false, turnRow: ensureTurnRow(firstRaw) };
                tell('speaking', mine.engine || '');
                firstSpeech = speak(code, firstRaw).catch(function () {});
              }
            }
          } else if (event[1] === 'done' || event[1] === 'queued') completed = item;
          else if (event[1] === 'approval') {
            var summary = [item.tool, item.message, item.command].filter(Boolean).join('\n\n');
            var choice = (item.choices || []).includes('once') && window.confirm(
              'Hermes needs approval for one action.\n\n' + (summary || 'Review the requested action.') + '\n\nAllow this action once?'
            ) ? 'once' : 'deny';
            if (L !== mine || mine.epoch !== runEpoch) return;
            var decision = await SPX.fetch('/api/chat/approval', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ token: item.token, choice: choice }), signal: controller.signal
            });
            if (L !== mine || mine.epoch !== runEpoch) return;
            if (!decision.ok) {
              var why = '';
              try { why = (await decision.json()).error || ''; } catch (err) { /* no JSON body */ }
              throw new Error(why || 'the action approval could not be sent');
            }
          } else if (event[1] === 'error') {
            throw new Error(item.error || 'the agent could not complete this turn');
          }
        };
        while (true) {
          var part = await reader.read();
          if (L !== mine || mine.epoch !== runEpoch) {
            try { await reader.cancel(); } catch (e) { /* closed */ }
            return;
          }
          if (part.done) break;
          buffer += decoder.decode(part.value, { stream: true }).replace(/\r\n/g, '\n');
          var end;
          while ((end = buffer.indexOf('\n\n')) !== -1) {
            await consume(buffer.slice(0, end));
            if (L !== mine || mine.epoch !== runEpoch) {
              try { await reader.cancel(); } catch (e) { /* closed */ }
              return;
            }
            buffer = buffer.slice(end + 2);
          }
        }
        if (L !== mine || mine.epoch !== runEpoch) {
          try { await reader.cancel(); } catch (e) { /* closed */ }
          return;
        }
        buffer += decoder.decode().replace(/\r\n/g, '\n');
        if (buffer.trim()) await consume(buffer);
        if (L !== mine || mine.epoch !== runEpoch) return;
        if (!completed) throw new Error('the agent connection ended before its answer was saved');
        window.AlfredChatRequests.observe(requestBody, completed);
        if (completed.busy && !completed.request_id) {
          if (mine.on.said) mine.on.said('That agent has an earlier Mac request pending.');
          again(mine); return;
        }
        if (completed.busy) completed = await window.AlfredChatRequests.wait(requestBody, null, controller.signal);
        reply = completed.reply || '';
      }
      if (L !== mine || mine.epoch !== runEpoch) return;
      mine.silent = 0;
      if (mine.on.said) mine.on.said(reply, ensureTurnRow(reply));
      if (!firstSpeech) {
        mine.mark = { think: now() - asked, from: now(), told: false, turnRow: ensureTurnRow(reply) };
        if (!mine.interrupted && mine.epoch === runEpoch) await speak(code, reply);
      } else {
        var spokenPrefix = plain(firstRaw), spokenReply = plain(reply);
        var remainder = spokenPrefix && spokenReply.startsWith(spokenPrefix)
          ? spokenReply.slice(spokenPrefix.length).trim()
          : (spokenPrefix && spokenReply.indexOf(spokenPrefix) !== -1
            ? spokenReply.slice(spokenReply.indexOf(spokenPrefix) + spokenPrefix.length).trim()
            : spokenReply);
        await firstSpeech;
        if (L === mine && mine.epoch === runEpoch && !mine.interrupted && remainder) await speak(code, remainder);
      }
      if (mine.chatAbort === controller) mine.chatAbort = null;
      if (L === mine && mine.epoch === runEpoch && !mine.interrupted) again(mine);
    } catch (err) {
      if (L === mine && mine.epoch === runEpoch && (!err || err.name !== 'AbortError')) {
        /* Close the browser reader and request on parse, approval, or stream errors. */
        try { if (reader) await reader.cancel(); } catch (cancelError) { /* already closed */ }
        try { controller.abort(); } catch (abortError) { /* already aborted */ }
        if (firstSpeech) await firstSpeech;
        if (L === mine && mine.epoch === runEpoch) {
          if (mine.chatAbort === controller) mine.chatAbort = null;
          if (mine.on.error) mine.on.error(err && err.message || 'SCYLAX did not answer');
          again(mine);
        }
      } else if (mine.chatAbort === controller) {
        mine.chatAbort = null;
      }
    } finally {
      if (mine.chatAbort === controller) mine.chatAbort = null;
      if (L === mine && mine.epoch === runEpoch) {
        mine.responseActive = false;
        stopInterruptRecognition(mine);
        if (!mine.interrupted) again(mine);
      }
    }
  }

  /* ---- listen ----------------------------------------------------------------------------------- */
  function listenBrowser(code) {
    var mine = L;
    var Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    var rec = new Rec(), heard = '', failed = false, silent = false;
    mine.rec = rec;
    rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = false;
    rec.onstart = function () { if (L === mine) tell('listening'); };
    rec.onresult = function (e) {
      if (L !== mine) return;
      heard = Array.prototype.map.call(e.results, function (r) { return r[0].transcript; }).join(' ');
      if (mine.on.partial) mine.on.partial(heard);
    };
    rec.onerror = function (e) {
      if (L !== mine) return;
      failed = true;
      if (e.error === 'no-speech') { silent = true; return; }
      hangUp(mine, e.error === 'not-allowed' ? 'The microphone was not allowed for this page.'
        : 'Voice input is not available right now.');
    };
    rec.onend = function () {
      if (L !== mine) return;
      mine.rec = null;
      if (handsFreeEnabled(mine) && stopCommand(heard, mine.code)) { hangUp(mine); return; }
      if (!failed && heard.trim()) { mine.silent = 0; answer(code, heard.trim()); }
      else if (!failed || silent) quiet(mine);
    };
    try { rec.start(); } catch (err) { mine.rec = null; hangUp(mine, 'Voice input could not start.'); }
  }

  /* A quiet turn keeps an open hands-free line listening until the owner hangs up. */
  function quiet(mine) {
    if (!L || L !== mine) return;
    if (mine.loop && !document.hidden) {
      clearTimeout(mine.retryTimer);
      mine.retryTimer = setTimeout(function () {
        if (L === mine) listen(mine.code);
      }, 500);
      return;
    }
    hangUp(mine, document.hidden ? 'Voice line paused while the tab is hidden.' : 'I did not catch anything. Tap again and speak.');
  }
  /* the line is done: close it before saying so, or the next tap reads as a second tap and hangs
     up a line that was never open */
  function hangUp(mine, msg) {
    if (!L || L !== mine) return;
    var on = mine.on;
    stop();
    if (msg && on && on.error) on.error(msg);
  }

  function stopClipWatch(mine) {
    var watch = mine.clipWatch;
    mine.clipWatch = null;
    if (!watch) return;
    clearInterval(watch.tick);
    clearTimeout(watch.limit);
    try { watch.source.disconnect(); watch.analyser.disconnect(); } catch (e) { /* closed */ }
    watch.context.close().catch(function () {});
  }

  // Server transcription needs the completed clip; finish it after a real speech/pause cycle.
  function watchClip(mine, stream, media) {
    var stopAtLimit = function () {
      if (L === mine && mine.media === media && media.state === 'recording') media.stop();
    };
    var limit = setTimeout(stopAtLimit, mine.cfg.input_mode === 'google' ? 59000 : 120000);
    var AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) {
      clearTimeout(limit);
      hangUp(mine, 'This browser cannot detect voice pauses. Choose browser recognition in Voice settings.');
      return;
    }
    var context, analyser, source;
    try {
      context = new AudioContext();
      analyser = context.createAnalyser(); analyser.fftSize = 1024;
      source = context.createMediaStreamSource(stream); source.connect(analyser);
      context.resume().catch(function () {
        if (L === mine && mine.media === media) hangUp(mine, 'Voice pause detection is blocked. Tap the voice control and try again.');
      });
    } catch (error) {
      clearTimeout(limit);
      if (context) context.close().catch(function () {});
      hangUp(mine, 'Voice pause detection could not start. Check microphone access and try again.');
      return;
    }
    var samples = new Float32Array(analyser.fftSize), floor = Infinity, speechSince = null, lastSpeech = null;
    var calibrationEnds = now() + 350;
    var watch = mine.clipWatch = {context: context, source: source, analyser: analyser, limit: limit};
    watch.tick = setInterval(function () {
      if (L !== mine || mine.media !== media) { stopClipWatch(mine); return; }
      analyser.getFloatTimeDomainData(samples);
      var energy = 0;
      for (var i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
      var rms = Math.sqrt(energy / samples.length), at = now();
      if (at < calibrationEnds) { floor = Math.min(floor, rms); return; }
      if (!Number.isFinite(floor)) floor = rms;
      if (lastSpeech === null) {
        if (rms > Math.max(0.006, floor * 2.5)) {
          if (speechSince === null) speechSince = at;
          if (at - speechSince >= 120) lastSpeech = at;
        } else { speechSince = null; floor = floor * 0.98 + rms * 0.02; }
      } else if (rms > Math.max(0.004, floor * 1.6)) lastSpeech = at;
      if (lastSpeech !== null && at - lastSpeech >= 1800) stopAtLimit();
    }, 30);
  }

  function listenClip(code) {
    var mine = L;
    mine.captureStarting = true;
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      mine.captureStarting = false;
      if (L !== mine) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      var mime = ['audio/webm', 'audio/mp4', 'audio/ogg'].filter(function (t) { return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t); })[0] || '';
      mine.stream = stream;
      var media = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined), chunks = [];
      mine.media = media;
      var startedAt = now();
      media.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      media.onstop = function () {
        stopClipWatch(mine);
        stream.getTracks().forEach(function (t) { t.stop(); });
        if (L !== mine) return;
        mine.media = null; mine.stream = null;
        if (mine.cfg.input_mode === 'google' && now() - startedAt > 60000) {
          hangUp(mine, 'That recording exceeded 60 seconds. Try a shorter request.');
          return;
        }
        var blob = new Blob(chunks, { type: mime || 'audio/webm' });
        if (!blob.size) { quiet(mine); return; }
        tell('thinking', 'working out what you said');
        SPX.fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob })
          .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'transcribing failed'); return d; }); })
          .then(function (d) {
            if (L !== mine) return;
            var text = (d.text || '').trim();
            if (!text) { quiet(mine); return; }
            if (handsFreeEnabled(mine) && stopCommand(text, mine.code)) { hangUp(mine); return; }
            mine.silent = 0;
            answer(code, text);
          })
          .catch(function (err) { if (L === mine) { tell('idle'); if (mine.on.error) mine.on.error(err.message); } });
      };
      media.start();
      watchClip(mine, stream, media);
      tell('listening');
    }).catch(function (err) {
      mine.captureStarting = false;
      hangUp(mine, err && err.name === 'NotAllowedError' ? 'The microphone was not allowed for this page.' : 'No microphone is available.');
    });
  }

  function busySpeech(mine) {
    return !!(mine && (mine.chatAbort || mine.audio || mine.speaking || mine.interruptRec || mine.responseActive || mine.greetingActive));
  }
  function listen(code) {
    if (!L || busySpeech(L) || L.rec || L.media || L.captureStarting) return;
    if (usesStudioInput(L.cfg)) listenClip(code); else listenBrowser(code);
  }
  /* the line stays open between turns: after the agent has spoken it listens again, so a
     conversation is a conversation rather than a series of taps */
  function again(mine) {
    if (!L || L !== mine || !mine.loop) { if (L === mine) tell('idle'); return; }
    if (busySpeech(mine)) return;
    listen(mine.code);
  }
  function start(code, on, opts) {
    /* a second tap on the same agent hangs up, whatever the line is doing at the time */
    if (L && L.code === code) { stop(); return Promise.resolve('stopped'); }
    stop();
    opts = opts || {};
    L = { code: code, on: on || {}, rec: null, media: null, stream: null, audio: null,
          loop: opts.loop !== false, greet: opts.greet !== false, silent: 0, cfg: null, engine: '', pending: null,
          voiceTurn: 0, speaking: false, interruptRec: null, listenTimer: null, interrupted: false, epoch: 0,
          voiceSession: true, audioRequests: new Set() };
    var mine = L;
    return config(true).then(function (cfg) {
      if (L !== mine) return 'cancelled';
      var blocked = micBlock(cfg);
      if (blocked) { hangUp(mine, blocked); return 'blocked'; }
      mine.cfg = cfg;
      if (!mine.greet) { listen(code); return 'listening'; }
      var greetingEpoch = mine.epoch;
      mine.greetingActive = true;
      mine.interruptRestarts = 0;
      tell('speaking');
      greetingText(code).then(function (t) { if (L === mine && t && mine.on.said) mine.on.said(t); });
      /* the greeting has to finish before the microphone opens, or it hears itself */
      return greetingAudio(mine, code).then(function (blob) {
        if (L !== mine || mine.epoch !== greetingEpoch) return 'cancelled';
        return play(mine, blob).then(function () {
          if (L !== mine || mine.epoch !== greetingEpoch || mine.interrupted) return 'cancelled';
          mine.greetingActive = false;
          stopInterruptRecognition(mine);
          listen(code);
          return 'listening';
        });
      });
    });
  }

  /* the same turn without a microphone: used by the typed line and by the tests */
  function say(code, text, on) {
    stop();
    L = { code: code, on: on || {}, rec: null, media: null, stream: null, audio: null, loop: false, silent: 0, cfg: null, engine: '', pending: null,
          voiceTurn: 0, speaking: false, interruptRec: null, listenTimer: null, interrupted: false, epoch: 0,
          voiceSession: false, audioRequests: new Set() };
    return answer(code, text);
  }

  function stop() {
    if (!L) return;
    var old = L;
    L = null;
    clearTimeout(old.retryTimer);
    clearTimeout(old.listenTimer);
    stopClipWatch(old);
    stopPlayback(old);
    if (old.rec) { try { old.rec.onend = old.rec.onresult = old.rec.onerror = null; old.rec.abort(); } catch (e) { /* gone */ } old.rec = null; }
    if (old.media) { try { old.media.stop(); } catch (e) { /* gone */ } old.media = null; }
    if (old.stream) { old.stream.getTracks().forEach(function (t) { t.stop(); }); old.stream = null; }
    if (old.on && old.on.state) old.on.state('idle', '');
  }

  window.__olvVoice = {
    start: start, say: say, stop: stop, config: config, greeting: greetingText,
    talking: function () { return !!L; },
    engine: function () { return L ? (L.engine || '') : ''; },
    listening: function () { return !!(L && (L.rec || L.media)); },
    sentenceBoundary: sentenceBoundary,
    stopCommand: stopCommand
  };
})();
