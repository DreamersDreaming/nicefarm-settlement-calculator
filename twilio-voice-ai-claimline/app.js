/* ClaimLine browser demo — UI glue around engine.js (the identical engine used by the tests). */
(function () {
  'use strict';

  var E = window.ClaimLineEngine;
  var $ = function (id) { return document.getElementById(id); };

  var els = {};
  var dataset = null;
  var fixtures = null;
  var engine = null;
  var pageStore = { seq: 0 };
  var active = false;
  var voiceOn = true;
  var speaking = false;
  var micOn = false;
  var recognition = null;
  var timerHandle = null;
  var callStartTs = 0;
  var playToken = 0;
  var voices = [];

  var STATE_STATUS = {
    start: 'On the line — how can Sori help?',
    need_order: 'Listening for the order number — say it, or press the 4 digits.',
    need_intent: 'Listening — claim, or settlement status?',
    need_claim_type: 'Listening — what happened to the delivery?',
    need_grade: 'Listening — which grade did it arrive as?',
    need_quantity: 'Listening — how much?',
    need_confirm: 'Waiting for your yes / no — or press 1 to file.',
    open: 'On the line — anything else?',
    ended: 'Call ended.'
  };

  function fmtWon(n) {
    if (n === null || n === undefined) return '—';
    return '₩' + E.formatWon(n);
  }

  function num(v) {
    if (v === null || v === undefined) return '—';
    var r = E.round2(v);
    return Math.abs(r - Math.round(r)) < 1e-9 ? String(Math.round(r)) : String(r);
  }

  function dateShort(iso) {
    var d = E.formatDate(iso); // "January 6, 2027"
    var p = d.split(' ');
    return p[0].slice(0, 3) + ' ' + p[1].replace(',', '') + ', ' + p[2];
  }

  function claimLabel(t) {
    return { short_weight: 'Short weight', grade_mismatch: 'Grade mismatch', damaged: 'Damaged boxes' }[t] || t;
  }

  function policyLabel(p) {
    return {
      auto_approve: 'AUTO-APPROVE',
      senior_review: 'SENIOR REVIEW',
      within_tolerance: 'WITHIN TOLERANCE',
      no_discrepancy: 'NO DISCREPANCY',
      out_of_range: 'OUT OF RANGE'
    }[p] || String(p).toUpperCase();
  }

  function policyClass(p) {
    if (p === 'auto_approve') return 'ok';
    if (p === 'senior_review' || p === 'out_of_range') return 'warn';
    return 'info';
  }

  // ---------------------------------------------------------------- transcript

  function clearTranscript() {
    els.transcript.querySelectorAll('.bubble, .empty-state').forEach(function (n) { n.remove(); });
  }

  function addBubble(role, text, extra, who) {
    var b = document.createElement('div');
    b.className = 'bubble ' + role + (extra ? ' ' + extra : '');
    var w = document.createElement('span');
    w.className = 'who';
    w.textContent = who || (role === 'agent' ? 'Sori' : 'Caller');
    var t = document.createElement('span');
    t.className = 'txt';
    t.textContent = text;
    b.appendChild(w);
    b.appendChild(t);
    els.transcript.appendChild(b);
    els.transcript.scrollTop = els.transcript.scrollHeight;
    return b;
  }

  function setStatus(text) { els.callStatus.textContent = text; }

  // ---------------------------------------------------------------- voice

  function loadVoices() {
    try { voices = window.speechSynthesis ? window.speechSynthesis.getVoices() || [] : []; } catch (e) { voices = []; }
  }

  function pickVoice() {
    if (!voices.length) loadVoices();
    var prefer = /Google US English|Samantha|Aria|Jenny|Zira|Female|Natural/i;
    var v = voices.find(function (x) { return /^en[-_]US/i.test(x.lang) && prefer.test(x.name); });
    if (!v) v = voices.find(function (x) { return /^en[-_]US/i.test(x.lang); });
    if (!v) v = voices.find(function (x) { return /^en/i.test(x.lang); });
    return v || null;
  }

  function cancelSpeech() {
    speaking = false;
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
    els.transcript.querySelectorAll('.bubble.speaking').forEach(function (n) { n.classList.remove('speaking'); });
  }

  function speak(text, bubble) {
    if (!text || !voiceOn || !('speechSynthesis' in window)) {
      if (bubble) bubble.classList.remove('speaking');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 1.04;
      u.pitch = 1.0;
      var v = pickVoice();
      if (v) u.voice = v;
      speaking = true;
      if (bubble) bubble.classList.add('speaking');
      var done = function () { speaking = false; if (bubble) bubble.classList.remove('speaking'); };
      u.onend = done;
      u.onerror = done;
      window.speechSynthesis.speak(u);
    } catch (e) {
      if (bubble) bubble.classList.remove('speaking');
    }
  }

  // ---------------------------------------------------------------- call flow

  function startTimer() {
    stopTimer();
    callStartTs = Date.now();
    els.callTimer.textContent = '00:00';
    timerHandle = setInterval(function () {
      var s = Math.floor((Date.now() - callStartTs) / 1000);
      var mm = String(Math.floor(s / 60)).padStart(2, '0');
      var ss = String(s % 60).padStart(2, '0');
      els.callTimer.textContent = mm + ':' + ss;
    }, 1000);
  }

  function stopTimer() {
    if (timerHandle) clearInterval(timerHandle);
    timerHandle = null;
  }

  function setControls(enabled) {
    els.sayInput.disabled = !enabled;
    els.btnSend.disabled = !enabled;
    els.btnEnd.disabled = !enabled;
    els.keypad.querySelectorAll('button').forEach(function (b) { b.disabled = !enabled; });
    var hasSR = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    els.btnSpeak.disabled = !enabled || !hasSR;
  }

  function resetScenarioChips() {
    els.scenarioRow.querySelectorAll('.chip').forEach(function (c) { c.classList.remove('playing'); });
  }

  function startCall() {
    playToken++;
    stopMic();
    cancelSpeech();
    resetScenarioChips();
    engine = E.createEngine(dataset, { store: pageStore });
    active = true;
    clearTranscript();
    resetPanels();
    setStatus('On the line — Sori is greeting you.');
    els.btnStart.textContent = '↻ New call';
    setControls(true);
    startTimer();
    var g = engine.greeting();
    var bubble = addBubble('agent', g);
    speak(g, bubble);
    render();
    els.sayInput.focus();
  }

  function endCall(silent) {
    playToken++;
    stopMic();
    cancelSpeech();
    active = false;
    stopTimer();
    setControls(false);
    resetScenarioChips();
    if (!silent) {
      var extra = '';
      if (engine && engine.ticket) extra = ' · ' + engine.ticket.reference + ' (' + engine.ticket.status.replace('_', ' ') + ')';
      setStatus('Call ended' + extra);
    }
  }

  function onEngineEnded() {
    var s = engine.snapshot();
    var label = s.outcome || 'ended';
    var ref = s.ticket ? ' · ' + s.ticket.reference : '';
    setStatus('Call complete — ' + label.replace('_', ' ') + ref + '. You can keep talking to start a new request.');
  }

  function updateStatusFromEngine() {
    if (!engine) return;
    if (engine.state === 'ended') return onEngineEnded();
    setStatus(STATE_STATUS[engine.state] || 'On the line.');
  }

  function sendUtterance(text, opts) {
    opts = opts || {};
    var t = String(text || '').trim();
    if (!t) return;
    if (!active) startCall();
    if (!opts.playback) { playToken++; resetScenarioChips(); }
    cancelSpeech();
    els.sayInput.value = '';
    addBubble('caller', t);
    var r = engine.handleUtterance(t);
    if (r.reply) {
      var bubble = addBubble('agent', r.reply);
      speak(r.reply, bubble);
    }
    render();
    updateStatusFromEngine();
  }

  function pressDtmf(digit, opts) {
    opts = opts || {};
    if (!active) startCall();
    if (!opts.playback) { playToken++; resetScenarioChips(); }
    cancelSpeech();
    addBubble('caller', '[ keypad ' + digit + ' ]', 'dtmf');
    var r = engine.handleDtmf(digit);
    if (r.reply) {
      var bubble = addBubble('agent', r.reply);
      speak(r.reply, bubble);
    }
    render();
    updateStatusFromEngine();
  }

  // ---------------------------------------------------------------- mic

  function updateMicButton() {
    if (micOn) {
      els.btnSpeak.textContent = '⏹ Listening…';
      els.btnSpeak.classList.add('listening');
    } else {
      els.btnSpeak.textContent = '🎤 Speak';
      els.btnSpeak.classList.remove('listening');
    }
  }

  function stopMic() {
    micOn = false;
    if (recognition) {
      try { recognition.onend = null; recognition.onresult = null; recognition.onerror = null; recognition.stop(); } catch (e) { /* ignore */ }
      recognition = null;
    }
    updateMicButton();
  }

  function startMic() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    if (!active) startCall();
    try {
      var rec = new SR();
      rec.lang = 'en-US';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = function (ev) {
        var interim = '';
        var finalText = '';
        for (var i = ev.resultIndex; i < ev.results.length; i++) {
          var r = ev.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        if (interim && speaking) cancelSpeech(); // barge-in: caller talks over Sori
        if (finalText.trim()) sendUtterance(finalText.trim());
      };
      rec.onerror = function (ev) {
        if (ev && (ev.error === 'not-allowed' || ev.error === 'service-not-allowed')) {
          stopMic();
          setStatus('Microphone permission was blocked — type below or play a demo call.');
        }
      };
      rec.onend = function () {
        if (micOn && active) { try { rec.start(); } catch (e) { /* ignore */ } }
      };
      recognition = rec;
      micOn = true;
      updateMicButton();
      rec.start();
    } catch (e) {
      stopMic();
      setStatus('Speech recognition could not start — type below or play a demo call.');
    }
  }

  function toggleMic() {
    if (micOn) stopMic();
    else startMic();
  }

  // ---------------------------------------------------------------- rendering

  function resetPanels() {
    els.orderCard.className = 'order-card muted';
    els.orderCard.textContent = 'No order on the line yet. Try “Claim on NF-1042 — 6 kilos short.”';
    els.calcCard.hidden = true;
    els.calcCard.innerHTML = '';
    els.ticketCard.hidden = true;
    els.ticketCard.innerHTML = '';
    els.ticketCard.className = 'ticket-card';
    els.ticketStatePill.textContent = 'no order';
    els.ticketStatePill.className = 'pill';
    els.traceList.innerHTML = '<li class="muted">nlu → lookup_order → compute_claim → policy_check → file_ticket</li>';
  }

  function renderOrder(o) {
    if (!o) return;
    var unit = o.grade_prices_krw_per_kg[o.grade];
    var gross = E.halfUp(o.delivered_kg * unit);
    var fee = E.halfUp(gross * o.fee_rate);
    var payout = gross - fee;
    var feePct = Math.round(o.fee_rate * 100);
    var statusText = o.status === 'paid' ? 'paid ' + dateShort(o.settlement_date) : 'scheduled ' + dateShort(o.settlement_date);
    els.orderCard.className = 'order-card';
    els.orderCard.innerHTML =
      '<div class="order-title">' + o.order_id + ' <small>' + o.crop + ' · ' + o.grade + '</small></div>' +
      '<table>' +
      '<tr><td>Buyer</td><td>' + o.buyer + '</td></tr>' +
      '<tr><td>Delivered</td><td>' + o.delivered_kg + ' kg <span class="muted">(' + o.boxes + ' boxes × ' + o.kg_per_box + ' kg)</span></td></tr>' +
      '<tr><td>Unit price</td><td>' + fmtWon(unit) + '/kg</td></tr>' +
      '<tr><td>Gross</td><td>' + fmtWon(gross) + '</td></tr>' +
      '<tr><td>Commission (' + feePct + '%)</td><td>−' + fmtWon(fee) + '</td></tr>' +
      '<tr><td><strong>Net settlement</strong></td><td><strong>' + fmtWon(payout) + '</strong></td></tr>' +
      '<tr><td>Settlement</td><td>' + statusText + '</td></tr>' +
      '</table>';
  }

  function renderCalc(snap) {
    var calc = (snap.pending && snap.pending.calc) || snap.lastCalc;
    var pending = snap.pending;
    els.calcCard.hidden = false;
    if (!calc && pending && pending.kind === 'paid_review') {
      els.calcCard.innerHTML =
        '<div class="calc-title"><strong>Already-paid settlement</strong><span class="pill warn">ACCOUNTS REVIEW</span></div>' +
        '<div class="calc-math">' + pending.order.order_id + ' was paid on ' + E.formatDate(pending.order.settlement_date) + '.\nNo automatic adjustment — an accounts review ticket needs your yes.</div>';
      return;
    }
    if (!calc) { els.calcCard.hidden = true; return; }

    var badge = '<span class="pill ' + policyClass(calc.policy) + '">' + policyLabel(calc.policy) + '</span>';
    var math = '';
    var rows = '';
    if (calc.claim_type === 'short_weight') {
      math = num(calc.short_kg) + ' kg short × ' + fmtWon(calc.unit_price_krw) + '/kg = ' + fmtWon(calc.adjustment_krw) +
        '\nshortfall ' + num(calc.percent) + '% of ' + num(calc.delivered_kg) + ' kg · weighing tolerance ' + num(calc.tolerance_percent) + '% (' + num(calc.tolerance_kg) + ' kg)';
    } else if (calc.claim_type === 'grade_mismatch') {
      math = 'Grade ' + calc.observed_grade + ' instead of ' + calc.invoiced_grade + ' → −' + fmtWon(calc.price_diff_krw) + '/kg' +
        '\n' + num(calc.affected_kg) + ' kg affected' + (calc.full_order ? ' (full order)' : '') + ' × diff = ' + fmtWon(calc.adjustment_krw);
    } else {
      math = (calc.damaged_boxes !== null && calc.damaged_boxes !== undefined ? num(calc.damaged_boxes) + ' boxes × ' + num(calc.damaged_boxes * 1) + ' → ' : '') +
        num(calc.damaged_kg) + ' kg damaged × ' + fmtWon(calc.unit_price_krw) + '/kg = ' + fmtWon(calc.adjustment_krw);
      if (calc.damaged_boxes !== null && calc.damaged_boxes !== undefined) {
        math = num(calc.damaged_boxes) + ' boxes → ' + num(calc.damaged_kg) + ' kg × ' + fmtWon(calc.unit_price_krw) + '/kg = ' + fmtWon(calc.adjustment_krw);
      }
    }
    if (calc.policy === 'within_tolerance') {
      rows += '<div class="calc-row"><span>Credit</span><span class="pos">' + fmtWon(0) + ' — inside tolerance</span></div>';
    } else if (calc.policy === 'no_discrepancy') {
      rows += '<div class="calc-row"><span>Credit</span><span class="pos">' + fmtWon(0) + ' — matches invoice</span></div>';
    } else if (calc.adjustment_krw !== null) {
      rows += '<div class="calc-row"><span>Claim credit</span><span class="neg">−' + fmtWon(calc.adjustment_krw) + '</span></div>' +
        '<div class="calc-row"><span>Current net settlement</span><span>' + fmtWon(calc.payout_krw) + '</span></div>' +
        '<div class="calc-row strong"><span>Revised settlement</span><span class="pos">' + fmtWon(calc.revised_payout_krw) + '</span></div>';
    }
    els.calcCard.innerHTML =
      '<div class="calc-title"><strong>' + claimLabel(calc.claim_type) + ' · ' + calc.order_id + '</strong>' + badge + '</div>' +
      '<div class="calc-math">' + math + '</div>' + rows;
  }

  function renderTicket(snap) {
    var t = snap.ticket;
    if (!t) { els.ticketCard.hidden = true; return; }
    els.ticketCard.hidden = false;
    els.ticketCard.className = 'ticket-card ' + t.status;
    var bits = [];
    bits.push(claimLabel(t.type) || t.type.replace(/_/g, ' '));
    if (t.order_id) bits.push(t.order_id);
    bits.push('status: ' + t.status.replace('_', ' '));
    if (t.adjustment_krw !== null && t.adjustment_krw !== undefined) bits.push('credit ' + fmtWon(t.adjustment_krw));
    if (t.revised_payout_krw !== null && t.revised_payout_krw !== undefined) bits.push('revised ' + fmtWon(t.revised_payout_krw));
    els.ticketCard.innerHTML =
      '<div class="ticket-ref">' + t.reference + '</div>' +
      '<div class="ticket-meta">' + bits.join(' · ') + '</div>';
  }

  function renderTrace(snap) {
    if (!snap || !snap.trace || !snap.trace.length) return;
    var items = snap.trace.slice(-40);
    els.traceList.innerHTML = '';
    items.forEach(function (t) {
      var li = document.createElement('li');
      var s = document.createElement('span');
      s.className = 'trace-step';
      s.textContent = t.step;
      var d = document.createElement('span');
      d.className = 'trace-detail';
      d.textContent = t.detail;
      li.appendChild(s); li.appendChild(d);
      els.traceList.appendChild(li);
    });
    els.traceList.scrollTop = els.traceList.scrollHeight;
  }

  function render() {
    if (!engine) return;
    var snap = engine.snapshot();
    if (snap.order) renderOrder(snap.order);
    renderCalc(snap);
    renderTicket(snap);
    renderTrace(snap);

    var calc = (snap.pending && snap.pending.calc) || snap.lastCalc;
    if (snap.ticket) {
      var cls = snap.ticket.status === 'approved' ? 'pill ok' : (snap.ticket.status === 'pending_review' ? 'pill warn' : 'pill info');
      els.ticketStatePill.textContent = snap.ticket.status.replace('_', ' ');
      els.ticketStatePill.className = cls;
    } else if (calc) {
      els.ticketStatePill.textContent = calc.policy.replace(/_/g, ' ');
      els.ticketStatePill.className = 'pill ' + policyClass(calc.policy);
    } else if (snap.order) {
      els.ticketStatePill.textContent = 'order found';
      els.ticketStatePill.className = 'pill info';
    } else {
      els.ticketStatePill.textContent = 'no order';
      els.ticketStatePill.className = 'pill';
    }
  }

  // ---------------------------------------------------------------- scenarios

  function buildScenarioChips() {
    els.scenarioRow.innerHTML = '';
    fixtures.scenarios.forEach(function (sc) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = sc.chip;
      b.title = sc.title + ' — ' + sc.blurb;
      b.dataset.scenario = sc.id;
      b.addEventListener('click', function () { playScenario(sc, b); });
      els.scenarioRow.appendChild(b);
    });
  }

  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }

  function playScenario(sc, chip) {
    startCall();
    var token = playToken;
    resetScenarioChips();
    if (chip) chip.classList.add('playing');
    (async function () {
      for (var i = 0; i < sc.turns.length; i++) {
        if (token !== playToken) return;
        await sleep(i === 0 ? 650 : 450);
        if (token !== playToken) return;
        var turn = sc.turns[i];
        if (Object.prototype.hasOwnProperty.call(turn, 'dtmf')) pressDtmf(turn.dtmf, { playback: true });
        else sendUtterance(turn.say, { playback: true });
        var words = String(engine.lastReply || '').split(/\s+/).filter(Boolean).length;
        await sleep(voiceOn ? Math.min(5200, 600 + words * 58) : Math.min(1400, 400 + words * 12));
      }
      if (token === playToken) {
        if (chip) chip.classList.remove('playing');
      }
    })();
  }

  // ---------------------------------------------------------------- wiring

  function wire() {
    els.btnStart.addEventListener('click', function () { startCall(); });
    els.btnEnd.addEventListener('click', function () { endCall(false); });
    els.btnSpeak.addEventListener('click', toggleMic);
    els.sayForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      sendUtterance(els.sayInput.value);
    });
    els.keypad.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () { pressDtmf(b.dataset.key); });
    });
    els.chkVoice.addEventListener('change', function () {
      voiceOn = els.chkVoice.checked;
      if (!voiceOn) cancelSpeech();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && speaking) cancelSpeech();
    });
    if ('speechSynthesis' in window) {
      loadVoices();
      try { window.speechSynthesis.addEventListener('voiceschanged', loadVoices); } catch (e) { /* ignore */ }
    }
  }

  function boot() {
    els = {
      transcript: $('transcript'), callStatus: $('callStatus'), callTimer: $('callTimer'),
      btnStart: $('btnStart'), btnSpeak: $('btnSpeak'), btnEnd: $('btnEnd'), chkVoice: $('chkVoice'),
      sayForm: $('sayForm'), sayInput: $('sayInput'), btnSend: $('btnSend'), keypad: $('keypad'),
      scenarioRow: $('scenarioRow'), orderCard: $('orderCard'), calcCard: $('calcCard'),
      ticketCard: $('ticketCard'), ticketStatePill: $('ticketStatePill'), traceList: $('traceList'),
      brainPill: $('brainPill')
    };
    wire();
    Promise.all([
      fetch('data/orders.json').then(function (r) { return r.json(); }),
      fetch('fixtures/scenarios.json').then(function (r) { return r.json(); })
    ]).then(function (res) {
      dataset = res[0];
      fixtures = res[1];
      buildScenarioChips();
      window.ClaimLine = {
        engineModule: E,
        dataset: dataset,
        fixtures: fixtures,
        runScenario: function (sc) { return E.runScenario(dataset, sc); },
        allScenarios: function () { return fixtures.scenarios.map(function (sc) { return E.runScenario(dataset, sc); }); },
        startCall: startCall,
        send: sendUtterance,
        dtmf: pressDtmf,
        getEngine: function () { return engine; }
      };
      window.__claimlineReady = true;
    }).catch(function (err) {
      setStatus('Could not load demo data: ' + err);
      window.__claimlineReady = false;
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
