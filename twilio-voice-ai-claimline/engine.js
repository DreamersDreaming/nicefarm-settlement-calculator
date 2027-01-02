/*
 * ClaimLine — NiceFarm Voice Claim Desk
 * Deterministic dialogue + settlement-verification engine (browser + Node/Bun build).
 *
 * The exact same rules are implemented in Python (claimline/engine.py, claimline/nlu.py,
 * claimline/domain.py). Both engines are checked against fixtures/scenarios.json, and a
 * parity check compares every reply string byte-for-byte.
 *
 * Design rule: every number the caller hears is computed here from data/orders.json.
 * No language model is allowed to invent or alter an amount.
 */
(function (global) {
  'use strict';

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  var GREETING = 'NiceFarm settlement desk, this is Sori. I can check a settlement or file a delivery claim. How can I help? You can also press 1 for a claim, or 2 for settlement status.';
  var CANCEL_TEXT = "Okay, I won't file it. Is there anything else I can help with?";
  var GOODBYE_TEXT = 'Thanks for calling NiceFarm. Goodbye.';
  var REPROMPT_CONFIRM = 'Would you like me to file this claim? Say yes, or press 1.';

  // ---------------------------------------------------------------- helpers

  function halfUp(x) {
    return Math.floor(x + 0.5 + 1e-9);
  }

  function round2(x) {
    return halfUp(x * 100) / 100;
  }

  function formatWon(n) {
    if (n === null || n === undefined) return '';
    var neg = n < 0;
    var s = String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + s;
  }

  function fmtNum(v) {
    if (v === null || v === undefined) return '';
    var r = round2(v);
    if (Math.abs(r - Math.round(r)) < 1e-9) return String(Math.round(r));
    return String(r);
  }

  function formatDate(iso) {
    var p = String(iso).split('-');
    return MONTHS[parseInt(p[1], 10) - 1] + ' ' + parseInt(p[2], 10) + ', ' + p[0];
  }

  // ---------------------------------------------------------------- NLU

  var NUM_UNITS = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
    seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
    sixty: 60, seventy: 70, eighty: 80, ninety: 90
  };
  var NUM_WORD_LIST = Object.keys(NUM_UNITS).concat(['hundred', 'thousand']);
  var NUM_WORD_ALT = NUM_WORD_LIST.join('|');
  var NUM_PHRASE_RE = new RegExp('\\b((?:' + NUM_WORD_ALT + ')(?:[\\s-]+(?:' + NUM_WORD_ALT + '))*)\\b', 'gi');

  function wordsToNumber(phrase) {
    var parts = String(phrase).trim().split(/[\s-]+/).filter(Boolean);
    var total = 0;
    var current = 0;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].toLowerCase();
      if (Object.prototype.hasOwnProperty.call(NUM_UNITS, p)) {
        current += NUM_UNITS[p];
      } else if (p === 'hundred') {
        current = (current || 1) * 100;
      } else if (p === 'thousand') {
        total += (current || 1) * 1000;
        current = 0;
      } else {
        return null;
      }
    }
    return total + current;
  }

  var RE = {
    sensitive: /\b(?:sick|sickness|ill|illness|poison\w*|hospital|ambulance|allerg\w*|recall|food\s+safety|foodborne|lawsuit|lawyer|attorney|police|sue|died|death|injur\w*|contaminat\w*)\b/,
    human: /\b(?:human|real\s+person|a\s+person|someone\s+real|agent|representative|operator|supervisor|manager|settlement\s+lead|call\s+me\s+back|callback)\b/,
    repeat: /\b(?:repeat|say\s+(?:that|it)\s+again|what\s+was\s+that|again\s+please|pardon)\b/,
    explain: /\b(?:how\s+did\s+you|how\s+do\s+you|how\s+is|how\s+was|why|breakdown|explain|calculate)\b/,
    greeting: /^(?:hi|hello|hey|good\s+(?:morning|afternoon|evening))\b/,
    goodbye: /\b(?:bye|goodbye|good\s+bye|that's\s+all|thats\s+all|that\s+is\s+all|nothing\s+else|nothing\s+more|hang\s+up|end\s+(?:the\s+)?call|we're\s+done|i'm\s+done)\b/,
    confirm: /^(?:yes|yeah|yep|yup|sure|ok|okay|correct|right|confirm|please\s+do|go\s+ahead|file\s+it|do\s+it)\b|\b(?:file\s+it|file\s+the\s+claim|go\s+ahead|please\s+file|confirm\s+it)\b/,
    deny: /^(?:no|nope|nah|don'?t|do\s+not|not\s+now|never\s*mind|cancel|stop)\b/,
    claimWord: /\b(?:claim|issue|problem|complain\w*|dispute|refund|credit|return|reject\w*|wrong)\b/,
    statusWord: /\b(?:when|paid|pay|payout|payment|settle\w*|status|how\s+much|amount|net|remit\w*|deposit|transfer|scheduled?)\b/,
    damaged: /\b(?:damag\w*|crush\w*|bruis\w*|rotten|spoil\w*|broken|broke|squash\w*|smash\w*|burst|mould|mold)\b/g,
    short_weight: /\b(?:short\w*|missing|less|fewer|lighter?|underweight|under\s+weight|weight)\b/g,
    grade_mismatch: /\b(?:grade|downgrade\w*|quality)\b/g
  };

  function normalize(text) {
    var t = String(text || '').toLowerCase().replace(/\u2019/g, "'");
    t = t.replace(/(\d),(?=\d{3}\b)/g, '$1');
    t = t.replace(NUM_PHRASE_RE, function (m) {
      var n = wordsToNumber(m);
      return n === null ? m : String(n);
    });
    return t.replace(/\s+/g, ' ').trim();
  }

  function lastMatchIndex(re, t) {
    re.lastIndex = 0;
    var idx = -1;
    var m;
    while ((m = re.exec(t)) !== null) {
      idx = m.index;
      if (m.index === re.lastIndex) re.lastIndex++;
    }
    return idx;
  }

  function firstNumber(re, t) {
    re.lastIndex = 0;
    var m = re.exec(t);
    return m ? { value: parseFloat(m[1]), match: m[0] } : null;
  }

  function extractOrderId(t, allowBare) {
    var m = t.match(/\b(?:n\s*\.?\s*f|nice\s*farm)\s*[-#:]?\s*(\d{4})\b/);
    if (m) return 'NF-' + m[1];
    m = t.match(/\border\s*(?:number|no\.?|#)?\s*(?:is\s*)?[#:]?\s*(\d{4})\b/);
    if (m) return 'NF-' + m[1];
    if (allowBare) {
      m = t.match(/\b(\d{4})\b/);
      if (m) return 'NF-' + m[1];
    }
    return null;
  }

  function mapGrade(g) {
    g = String(g).toLowerCase();
    if (g === 'special') return 'Special';
    return g.toUpperCase();
  }

  function extractGrade(t, expectGrade) {
    var m = t.match(/\bgrade\s*(special|[ab])\b/);
    if (m) return mapGrade(m[1]);
    m = t.match(/\b(?:arrived|arrive|came|come|delivered|sent|marked|labeled|labelled)\s+(?:as\s+|in\s+)?(?:grade\s+)?(special|[ab])\b/);
    if (m) return mapGrade(m[1]);
    if (expectGrade) {
      if (/\bspecial\b/.test(t)) return 'Special';
      if (/\bb\b/.test(t)) return 'B';
      if (/^\s*(?:it'?s|it\s+is|it\s+was|they\s+are|they\s+were|as)?\s*a\s*[.!]*\s*$/.test(t)) return 'A';
    }
    return null;
  }

  function extractClaimType(t) {
    var best = null;
    var bestIdx = -1;
    var types = ['damaged', 'short_weight', 'grade_mismatch'];
    for (var i = 0; i < types.length; i++) {
      var idx = lastMatchIndex(RE[types[i]], t);
      if (idx > bestIdx) {
        bestIdx = idx;
        best = types[i];
      }
    }
    return best;
  }

  function parseUtterance(text, ctx) {
    ctx = ctx || {};
    var t = normalize(text);
    var allowBareOrder = ctx.state === 'need_order';
    var expectGrade = ctx.state === 'need_grade';
    var expectQuantity = ctx.state === 'need_quantity';

    var orderId = extractOrderId(t, allowBareOrder);
    var grade = extractGrade(t, expectGrade);
    var claimType = extractClaimType(t);

    var kgHit = firstNumber(/(\d+(?:\.\d+)?)\s*(?:kilos?|kilograms?|kgs?)\b/, t);
    var boxHit = firstNumber(/(\d+)\s*(?:boxes|box|cartons?|crates?)\b/, t);

    // A number not tied to a unit, an order id, or a percentage.
    var bareText = t;
    if (orderId) bareText = bareText.replace(/\b(?:n\s*\.?\s*f|nice\s*farm)?\s*[-#:]?\s*\d{4}\b/, ' ');
    if (kgHit) bareText = bareText.replace(kgHit.match, ' ');
    if (boxHit) bareText = bareText.replace(boxHit.match, ' ');
    bareText = bareText.replace(/\d+(?:\.\d+)?\s*(?:percent|%)/g, ' ');
    var bareHit = bareText.match(/\b(\d+(?:\.\d+)?)\b/);
    var bareNum = bareHit ? parseFloat(bareHit[1]) : null;

    var effectiveType = claimType || ctx.currentClaimType || null;
    var out = {
      raw: String(text || ''),
      normalized: t,
      order_id: orderId,
      claim_type: claimType,
      observed_grade: grade,
      short_kg: null,
      damaged_boxes: null,
      damaged_kg: null,
      affected_kg: null,
      intent: 'unknown'
    };

    if (effectiveType === 'short_weight') {
      if (kgHit) out.short_kg = kgHit.value;
      else if (expectQuantity && bareNum !== null) out.short_kg = bareNum;
    } else if (effectiveType === 'damaged') {
      if (boxHit) out.damaged_boxes = Math.round(boxHit.value);
      else if (kgHit) out.damaged_kg = kgHit.value;
      else if (expectQuantity && bareNum !== null) out.damaged_boxes = Math.round(bareNum);
    } else if (effectiveType === 'grade_mismatch') {
      if (kgHit) out.affected_kg = kgHit.value;
    }

    var flags = {
      sensitive: RE.sensitive.test(t),
      human: RE.human.test(t),
      repeat: RE.repeat.test(t),
      explain: RE.explain.test(t),
      greeting: RE.greeting.test(t),
      goodbye: RE.goodbye.test(t),
      confirm: RE.confirm.test(t),
      deny: RE.deny.test(t),
      claimWord: RE.claimWord.test(t),
      statusWord: RE.statusWord.test(t)
    };
    out.flags = flags;

    if (flags.sensitive) out.intent = 'sensitive';
    else if (flags.human) out.intent = 'human';
    else if (flags.repeat) out.intent = 'repeat';
    else if (flags.explain && ctx.state === 'need_confirm') out.intent = 'explain';
    else if (ctx.state === 'need_confirm' && flags.confirm) out.intent = 'confirm';
    else if (ctx.state === 'need_confirm' && flags.deny) out.intent = 'deny';
    else if (flags.greeting && !out.claim_type && !out.order_id && !flags.statusWord && !flags.claimWord) out.intent = 'greeting';
    else if (flags.goodbye) out.intent = 'goodbye';
    else if (out.claim_type || flags.claimWord) out.intent = 'claim';
    else if (flags.statusWord) out.intent = 'status';
    else if (out.order_id) out.intent = 'order_only';
    else if (effectiveType && (out.short_kg !== null || out.damaged_boxes !== null || out.damaged_kg !== null || out.affected_kg !== null || out.observed_grade)) out.intent = 'claim';

    return out;
  }

  // ---------------------------------------------------------------- domain math

  function computeClaim(order, slots, desk) {
    var unit = order.grade_prices_krw_per_kg[order.grade];
    var gross = halfUp(order.delivered_kg * unit);
    var fee = halfUp(gross * order.fee_rate);
    var payout = gross - fee;
    var base = {
      claim_type: slots.claimType,
      order_id: order.order_id,
      delivered_kg: order.delivered_kg,
      unit_price_krw: unit,
      gross_krw: gross,
      fee_krw: fee,
      payout_krw: payout,
      invoiced_grade: order.grade
    };
    var limit = desk.auto_approve_limit_krw;
    var adj;
    var revised;
    var policyFor = function (a) { return a <= limit ? 'auto_approve' : 'senior_review'; };

    if (slots.claimType === 'short_weight') {
      var shortKg = slots.shortKg;
      var pct = round2((shortKg / order.delivered_kg) * 100);
      var tolPct = round2(desk.weight_tolerance_rate * 100);
      var tolKg = round2(order.delivered_kg * desk.weight_tolerance_rate);
      var extra = { short_kg: shortKg, percent: pct, tolerance_percent: tolPct, tolerance_kg: tolKg };
      if (shortKg > order.delivered_kg) {
        return Object.assign({}, base, extra, { policy: 'out_of_range', adjustment_krw: null, revised_payout_krw: null });
      }
      if (shortKg <= tolKg) {
        return Object.assign({}, base, extra, { policy: 'within_tolerance', adjustment_krw: 0, revised_payout_krw: payout });
      }
      adj = halfUp(shortKg * unit);
      revised = payout - adj;
      return Object.assign({}, base, extra, { adjustment_krw: adj, revised_payout_krw: revised, policy: policyFor(adj) });
    }

    if (slots.claimType === 'grade_mismatch') {
      var obs = slots.observedGrade;
      var obsPrice = order.grade_prices_krw_per_kg[obs];
      var diff = unit - obsPrice;
      var kg = slots.affectedKg !== null && slots.affectedKg !== undefined ? slots.affectedKg : order.delivered_kg;
      var gExtra = { observed_grade: obs, price_diff_krw: diff, affected_kg: kg, full_order: slots.affectedKg === null || slots.affectedKg === undefined };
      if (diff <= 0) {
        return Object.assign({}, base, gExtra, { policy: 'no_discrepancy', adjustment_krw: 0, revised_payout_krw: payout });
      }
      if (kg > order.delivered_kg) {
        return Object.assign({}, base, gExtra, { policy: 'out_of_range', adjustment_krw: null, revised_payout_krw: null });
      }
      adj = halfUp(diff * kg);
      revised = payout - adj;
      return Object.assign({}, base, gExtra, { adjustment_krw: adj, revised_payout_krw: revised, policy: policyFor(adj) });
    }

    if (slots.claimType === 'damaged') {
      var boxes = slots.damagedBoxes;
      var dkg = boxes !== null && boxes !== undefined ? round2(boxes * order.kg_per_box) : slots.damagedKg;
      var dExtra = { damaged_boxes: boxes, damaged_kg: dkg };
      if (dkg > order.delivered_kg) {
        return Object.assign({}, base, dExtra, { policy: 'out_of_range', adjustment_krw: null, revised_payout_krw: null });
      }
      adj = halfUp(dkg * unit);
      revised = payout - adj;
      return Object.assign({}, base, dExtra, { adjustment_krw: adj, revised_payout_krw: revised, policy: policyFor(adj) });
    }

    throw new Error('unknown claim type: ' + slots.claimType);
  }

  // ---------------------------------------------------------------- reply text

  function W(n) { return formatWon(n); }
  function N(v) { return fmtNum(v); }

  function orderSummary(o) {
    return 'Got it — order ' + o.order_id + ': ' + o.delivered_kg + ' kilos of ' + o.crop.toLowerCase() + ', ' + o.grade + ' grade, from ' + o.buyer + '.';
  }

  function otherGrades(o) {
    var keys = Object.keys(o.grade_prices_krw_per_kg).filter(function (g) { return g !== o.grade; });
    keys.sort(function (a, b) { return o.grade_prices_krw_per_kg[b] - o.grade_prices_krw_per_kg[a]; });
    return keys.join(' or ');
  }

  function gradeQuestion(o, affectedKg) {
    var what = affectedKg !== null && affectedKg !== undefined ? 'those ' + N(affectedKg) + ' kilos' : 'the ' + o.crop.toLowerCase();
    return 'What grade did ' + what + ' arrive as — ' + otherGrades(o) + '? The invoice says ' + o.grade + '.';
  }

  function statusText(o) {
    var unit = o.grade_prices_krw_per_kg[o.grade];
    var gross = halfUp(o.delivered_kg * unit);
    var fee = halfUp(gross * o.fee_rate);
    var payout = gross - fee;
    var feePct = Math.round(o.fee_rate * 100);
    if (o.status === 'paid') {
      return 'Order ' + o.order_id + ': ' + o.delivered_kg + ' kilos at ' + W(unit) + ' won per kilo is ' + W(gross) + ' won. After the ' + feePct + ' percent commission of ' + W(fee) + ' won, the net settlement was ' + W(payout) + ' won, paid on ' + formatDate(o.settlement_date) + '. Anything else?';
    }
    return 'Order ' + o.order_id + ': ' + o.delivered_kg + ' kilos at ' + W(unit) + ' won per kilo is ' + W(gross) + ' won. After the ' + feePct + ' percent commission of ' + W(fee) + ' won, the net settlement is ' + W(payout) + ' won, scheduled for ' + formatDate(o.settlement_date) + '. Anything else?';
  }

  function reviewTail(limit) {
    return "— above my " + W(limit) + " won approval limit, so I'll file it for senior review. A settlement lead will call you back within one business day. ";
  }

  function readbackText(calc, desk) {
    var from = W(calc.payout_krw);
    var to = W(calc.revised_payout_krw);
    var adj = W(calc.adjustment_krw);
    var review = calc.policy === 'senior_review';
    if (calc.claim_type === 'short_weight') {
      if (review) {
        return N(calc.short_kg) + ' kilos at ' + W(calc.unit_price_krw) + ' won per kilo is a ' + adj + ' won credit ' + reviewTail(desk.auto_approve_limit_krw) +
          'Your net settlement would go from ' + from + ' to ' + to + ' won. Shall I file it? Say yes, or press 1.';
      }
      return N(calc.short_kg) + ' kilos on this ' + N(calc.delivered_kg) + ' kilo order is ' + N(calc.percent) + ' percent, above the ' + N(calc.tolerance_percent) + ' percent weighing tolerance. At ' + W(calc.unit_price_krw) + ' won per kilo, that\'s a ' + adj + ' won credit. Your net settlement goes from ' + from + ' to ' + to + ' won. Shall I file this claim? Say yes, or press 1.';
    }
    if (calc.claim_type === 'grade_mismatch') {
      var affected = calc.full_order ? 'the full ' + N(calc.affected_kg) + ' kilos' : 'the ' + N(calc.affected_kg) + ' kilos affected';
      var head = 'Grade ' + calc.observed_grade + ' instead of ' + calc.invoiced_grade + ' is ' + W(calc.price_diff_krw) + ' won per kilo less. Over ' + affected + ', that\'s a ' + adj + ' won credit';
      if (review) {
        return head + ' ' + reviewTail(desk.auto_approve_limit_krw) + 'Your net settlement would go from ' + from + ' to ' + to + ' won. Shall I file it? Say yes, or press 1.';
      }
      return head + '. Your net settlement goes from ' + from + ' to ' + to + ' won. Shall I file this claim? Say yes, or press 1.';
    }
    // damaged
    var dmgHead;
    if (calc.damaged_boxes !== null && calc.damaged_boxes !== undefined) {
      dmgHead = N(calc.damaged_boxes) + ' boxes is ' + N(calc.damaged_kg) + ' kilos at ' + W(calc.unit_price_krw) + ' won per kilo';
    } else {
      dmgHead = N(calc.damaged_kg) + ' kilos at ' + W(calc.unit_price_krw) + ' won per kilo';
    }
    if (review) {
      return dmgHead + ' — a ' + adj + ' won credit ' + reviewTail(desk.auto_approve_limit_krw) + 'Your net settlement would go from ' + from + ' to ' + to + ' won. Shall I file it? Say yes, or press 1.';
    }
    return dmgHead + ' — a ' + adj + ' won credit. Your net settlement goes from ' + from + ' to ' + to + ' won. Shall I file this claim? Say yes, or press 1.';
  }

  function explainText(calc, desk) {
    var from = W(calc.payout_krw);
    var to = W(calc.revised_payout_krw);
    var adj = W(calc.adjustment_krw);
    if (calc.claim_type === 'short_weight') {
      return N(calc.short_kg) + ' kilos at ' + W(calc.unit_price_krw) + ' won per kilo is ' + adj + ' won. That\'s a ' + N(calc.percent) + ' percent shortfall on ' + N(calc.delivered_kg) + ' kilos, above the ' + N(calc.tolerance_percent) + ' percent weighing tolerance. Your net settlement goes from ' + from + ' to ' + to + ' won. Shall I file this claim? Say yes, or press 1.';
    }
    if (calc.claim_type === 'grade_mismatch') {
      return 'Grade ' + calc.observed_grade + ' is ' + W(calc.price_diff_krw) + ' won per kilo below ' + calc.invoiced_grade + '. ' + N(calc.affected_kg) + ' kilos at that difference is ' + adj + ' won. Your net settlement goes from ' + from + ' to ' + to + ' won. Shall I file this claim? Say yes, or press 1.';
    }
    return N(calc.damaged_kg) + ' kilos at ' + W(calc.unit_price_krw) + ' won per kilo is ' + adj + ' won. Your net settlement goes from ' + from + ' to ' + to + ' won. Shall I file this claim? Say yes, or press 1.';
  }

  function withinToleranceText(calc) {
    return N(calc.short_kg) + ' kilos is ' + N(calc.percent) + ' percent of this ' + N(calc.delivered_kg) + ' kilo order — inside our ' + N(calc.tolerance_percent) + ' percent weighing tolerance, so no credit applies. Is there anything else I can help with?';
  }

  function noDiscrepancyText(calc) {
    return 'The invoice already shows ' + calc.invoiced_grade + ' grade, so there\'s no grade difference to credit. Is there anything else I can help with?';
  }

  function paidOfferText(o) {
    return 'Order ' + o.order_id + ' was already paid on ' + formatDate(o.settlement_date) + ". I can't change a paid settlement on this call, but I can open an accounts review ticket and have a settlement lead call you back within one business day. Would you like me to do that?";
  }

  function callbackText(ref) {
    return "Of course. I've flagged this call for a callback from the settlement team — they'll call you back within one business day. Your reference is " + ref + '. Thanks for calling NiceFarm.';
  }

  function foodSafetyText(ref) {
    return "I'm sorry to hear that. Food safety reports need a person right away, so I've flagged this call for the settlement lead to call you back within one business day. Your reference is " + ref + '. Thanks for calling NiceFarm.';
  }

  // ---------------------------------------------------------------- engine

  function createEngine(dataset, options) {
    options = options || {};
    var desk = dataset.desk;
    var ordersById = {};
    (dataset.orders || []).forEach(function (o) { ordersById[o.order_id] = o; });
    var store = options.store || { seq: 0 };

    var e = {
      desk: desk,
      ordersById: ordersById,
      store: store,
      state: 'start',
      intent: null,
      orderId: null,
      order: null,
      slots: { claimType: null, shortKg: null, damagedBoxes: null, damagedKg: null, observedGrade: null, affectedKg: null },
      pending: null,
      ticket: null,
      tickets: [],
      outcome: null,
      lastReply: '',
      lastCalc: null,
      dtmfBuffer: '',
      transcript: [],
      trace: [],
      callId: options.callId || null
    };

    function trace(step, detail) {
      e.trace.push({ step: step, detail: detail });
    }

    function say(text) {
      if (text) {
        e.transcript.push({ role: 'agent', text: text });
      }
      e.lastReply = text;
      return text;
    }

    function hear(text) {
      e.transcript.push({ role: 'caller', text: text });
    }

    function clearClaimSlots() {
      e.slots = { claimType: null, shortKg: null, damagedBoxes: null, damagedKg: null, observedGrade: null, affectedKg: null };
      e.pending = null;
    }

    function resetOrderState() {
      e.order = null;
      clearClaimSlots();
    }

    function nextRef() {
      e.store.seq = (e.store.seq || 0) + 1;
      return 'CLM-' + String(e.store.seq).padStart(4, '0');
    }

    function createTicket(fields) {
      var t = Object.assign({ reference: nextRef(), created_at: new Date().toISOString() }, fields);
      e.tickets.push(t);
      e.ticket = t;
      trace('file_ticket', t.reference + ' ' + t.type + ' ' + t.status + (t.adjustment_krw !== null && t.adjustment_krw !== undefined ? ' ' + t.adjustment_krw + ' won' : ''));
      return t.reference;
    }

    function mergeParsed(p) {
      var changed = false;
      if (p.order_id && p.order_id !== e.orderId) {
        e.orderId = p.order_id;
        resetOrderState();
        e.dtmfBuffer = '';
        changed = true;
        trace('slot', 'order_id=' + p.order_id);
      }
      if (p.claim_type && p.claim_type !== e.slots.claimType) {
        if (e.slots.claimType) e.typeChanged = true;
        e.slots = { claimType: p.claim_type, shortKg: null, damagedBoxes: null, damagedKg: null, observedGrade: null, affectedKg: null };
        e.pending = null;
        changed = true;
        trace('slot', 'claim_type=' + p.claim_type);
      }
      if (p.short_kg !== null && p.short_kg !== undefined && p.short_kg !== e.slots.shortKg) {
        e.slots.shortKg = p.short_kg; changed = true; trace('slot', 'short_kg=' + p.short_kg);
      }
      if (p.damaged_boxes !== null && p.damaged_boxes !== undefined && p.damaged_boxes !== e.slots.damagedBoxes) {
        e.slots.damagedBoxes = p.damaged_boxes; changed = true; trace('slot', 'damaged_boxes=' + p.damaged_boxes);
      }
      if (p.damaged_kg !== null && p.damaged_kg !== undefined && p.damaged_kg !== e.slots.damagedKg) {
        e.slots.damagedKg = p.damaged_kg; changed = true; trace('slot', 'damaged_kg=' + p.damaged_kg);
      }
      if (p.observed_grade && p.observed_grade !== e.slots.observedGrade) {
        e.slots.observedGrade = p.observed_grade; changed = true; trace('slot', 'observed_grade=' + p.observed_grade);
      }
      if (p.affected_kg !== null && p.affected_kg !== undefined && p.affected_kg !== e.slots.affectedKg) {
        e.slots.affectedKg = p.affected_kg; changed = true; trace('slot', 'affected_kg=' + p.affected_kg);
      }
      if (p.intent === 'claim' || p.intent === 'status') {
        if (e.intent !== p.intent) trace('intent', p.intent);
        e.intent = p.intent;
      }
      return changed;
    }

    function lookupIfNeeded() {
      if (e.orderId && !e.order) {
        var id = e.orderId;
        var found = ordersById[id];
        if (!found) {
          trace('lookup_order', id + ' → not found');
          e.orderId = null;
          e.dtmfBuffer = '';
          e.state = 'need_order';
          return "I can't find order " + id + ' in the settlement desk. Could you check the number and say it again?';
        }
        e.order = found;
        e.orderId = found.order_id;
        trace('lookup_order', id + ' → ' + found.delivered_kg + ' kg ' + found.crop + ' (' + found.grade + '), ' + found.buyer);
      }
      return null;
    }

    function orderQuestion() {
      if (e.intent === 'status') {
        return "Sure. What's the order number? It starts with N F, then four digits — for example, N F 1042.";
      }
      return "I can help with that. What's the order number? It starts with N F, then four digits — for example, N F 1042.";
    }

    function evaluateClaim() {
      var calc = computeClaim(e.order, e.slots, desk);
      e.lastCalc = calc;
      var prefix = '';
      if (e.typeChanged) {
        prefix = calc.claim_type === 'short_weight' ? 'Short weight, then — ' : (calc.claim_type === 'grade_mismatch' ? 'Grade issue, then — ' : 'Damaged boxes, then — ');
        e.typeChanged = false;
      }
      trace('compute_claim', calc.claim_type + ' → ' + (calc.adjustment_krw === null ? 'out_of_range' : calc.adjustment_krw + ' won') + ' (policy ' + calc.policy + ')');
      if (calc.policy === 'within_tolerance') {
        e.pending = null;
        e.outcome = 'within_tolerance';
        e.state = 'open';
        clearClaimSlotsKeepOutcome();
        return prefix + withinToleranceText(calc);
      }
      if (calc.policy === 'no_discrepancy') {
        e.pending = null;
        e.state = 'open';
        clearClaimSlotsKeepOutcome();
        return prefix + noDiscrepancyText(calc);
      }
      if (calc.policy === 'out_of_range') {
        var ref = createTicket({ type: 'out_of_range_review', order_id: e.order.order_id, status: 'pending_review', adjustment_krw: null, revised_payout_krw: null });
        e.pending = null;
        e.outcome = 'pending_review';
        e.state = 'ended';
        return prefix + "That's more than the whole " + e.order.delivered_kg + " kilo delivery, so I can't adjust it automatically. I'll flag this call for a settlement lead to call you back within one business day. Your reference is " + ref + '. Thanks for calling NiceFarm.';
      }
      e.pending = { kind: 'claim', calc: calc };
      e.state = 'need_confirm';
      trace('policy_check', calc.policy + ' (limit ' + desk.auto_approve_limit_krw + ' won)');
      return prefix + readbackText(calc, desk);
    }

    function clearClaimSlotsKeepOutcome() {
      var outcome = e.outcome;
      e.slots = { claimType: null, shortKg: null, damagedBoxes: null, damagedKg: null, observedGrade: null, affectedKg: null };
      e.outcome = outcome;
    }

    function advance() {
      var notFound = lookupIfNeeded();
      if (notFound) return notFound;

      if (!e.intent) {
        if (e.order) {
          e.state = 'need_intent';
          return orderSummary(e.order) + ' Is this about a delivery claim, or the settlement status?';
        }
        e.state = 'start';
        return 'I can check a settlement or file a delivery claim — what do you need?';
      }

      if (e.intent === 'status') {
        if (!e.order) {
          e.state = 'need_order';
          return orderQuestion();
        }
        e.state = 'open';
        if (!e.outcome) e.outcome = 'info';
        return statusText(e.order);
      }

      // claim
      if (!e.order) {
        e.state = 'need_order';
        return orderQuestion();
      }
      var o = e.order;
      if (o.status === 'paid') {
        e.pending = { kind: 'paid_review', order: o, calc: null };
        e.state = 'need_confirm';
        trace('policy_check', 'paid order → accounts review');
        return paidOfferText(o);
      }
      if (!e.slots.claimType) {
        e.state = 'need_claim_type';
        return orderSummary(o) + ' What happened — short weight, a grade difference, or damaged boxes?';
      }
      if (e.slots.claimType === 'short_weight') {
        if (e.slots.shortKg === null) {
          e.state = 'need_quantity';
          return orderSummary(o) + ' How many kilos short was the delivery?';
        }
        return evaluateClaim();
      }
      if (e.slots.claimType === 'grade_mismatch') {
        if (!e.slots.observedGrade) {
          e.state = 'need_grade';
          return orderSummary(o) + ' ' + gradeQuestion(o, e.slots.affectedKg);
        }
        return evaluateClaim();
      }
      if (e.slots.claimType === 'damaged') {
        if (e.slots.damagedBoxes === null && e.slots.damagedKg === null) {
          e.state = 'need_quantity';
          return orderSummary(o) + ' How many boxes were damaged? You can also tell me the kilos.';
        }
        return evaluateClaim();
      }
      e.state = 'open';
      return 'Is there anything else I can help with?';
    }

    function repromptText() {
      if (e.state === 'need_order') return orderQuestion();
      if (e.state === 'need_intent') return 'Is this about a delivery claim, or the settlement status?';
      if (e.state === 'need_claim_type') return 'What happened — short weight, a grade difference, or damaged boxes?';
      if (e.state === 'need_grade') return gradeQuestion(e.order, e.slots.affectedKg);
      if (e.state === 'need_quantity') {
        if (e.slots.claimType === 'short_weight') return 'How many kilos short was the delivery?';
        if (e.slots.claimType === 'damaged') return 'How many boxes were damaged? You can also tell me the kilos.';
        return 'Could you tell me the quantity?';
      }
      if (e.state === 'need_confirm') return REPROMPT_CONFIRM;
      return 'I can check a settlement or file a delivery claim — what do you need?';
    }

    function filePending() {
      if (!e.pending) return 'There is nothing to file right now. How can I help?';
      if (e.pending.kind === 'paid_review') {
        var o = e.pending.order;
        var refPaid = createTicket({ type: 'paid_order_review', order_id: o.order_id, status: 'pending_review', adjustment_krw: null, revised_payout_krw: null });
        e.pending = null;
        e.outcome = 'pending_review';
        e.state = 'ended';
        return 'Filed for accounts review. Your reference is ' + refPaid + '. A settlement lead will call you back within one business day. Thanks for calling NiceFarm.';
      }
      var calc = e.pending.calc;
      e.lastCalc = calc;
      var approved = calc.policy === 'auto_approve';
      var ref = createTicket({
        type: calc.claim_type,
        order_id: calc.order_id,
        status: approved ? 'approved' : 'pending_review',
        adjustment_krw: calc.adjustment_krw,
        revised_payout_krw: calc.revised_payout_krw
      });
      e.pending = null;
      e.outcome = approved ? 'filed' : 'pending_review';
      e.state = 'ended';
      if (approved) {
        return 'Filed. Your claim reference is ' + ref + '. The ' + W(calc.adjustment_krw) + ' won credit will be applied to the settlement on ' + formatDate(e.order.settlement_date) + '. Thanks for calling NiceFarm.';
      }
      return 'Filed for senior review. Your reference is ' + ref + '. A settlement lead will call you back within one business day. Thanks for calling NiceFarm.';
    }

    function result(intent, reply) {
      say(reply);
      return {
        intent: intent,
        state: e.state,
        reply: reply,
        outcome: e.outcome,
        ticket: e.ticket,
        tickets: e.tickets.slice(),
        calculation: e.pending && e.pending.calc ? e.pending.calc : e.lastCalc
      };
    }

    e.greeting = function () {
      e.state = 'start';
      trace('session', 'call answered');
      say(GREETING);
      return GREETING;
    };

    e.handleUtterance = function (text) {
      hear(text);
      var p = parseUtterance(text, {
        state: e.state,
        currentClaimType: e.slots.claimType
      });
      trace('nlu', 'intent=' + p.intent + ' order=' + (p.order_id || '-') + ' type=' + (p.claim_type || '-') +
        ' short=' + (p.short_kg !== null ? p.short_kg : '-') + ' boxes=' + (p.damaged_boxes !== null ? p.damaged_boxes : '-') +
        ' kg=' + (p.damaged_kg !== null ? p.damaged_kg : '-') + ' grade=' + (p.observed_grade || '-') + ' affected=' + (p.affected_kg !== null ? p.affected_kg : '-'));

      if (p.intent === 'sensitive') {
        e.pending = null;
        var refS = createTicket({ type: 'food_safety_escalation', order_id: null, status: 'open', adjustment_krw: null, revised_payout_krw: null });
        e.outcome = 'callback';
        e.state = 'ended';
        return result('sensitive', foodSafetyText(refS));
      }
      if (p.intent === 'human') {
        e.pending = null;
        var refH = createTicket({ type: 'callback', order_id: null, status: 'open', adjustment_krw: null, revised_payout_krw: null });
        e.outcome = 'callback';
        e.state = 'ended';
        return result('human', callbackText(refH));
      }
      if (p.intent === 'repeat' && e.lastReply) {
        return result('repeat', e.lastReply);
      }
      if (p.intent === 'explain' && e.state === 'need_confirm') {
        if (e.pending && e.pending.kind === 'claim' && e.pending.calc) {
          return result('explain', explainText(e.pending.calc, desk));
        }
        return result('explain', "There's no new amount on this one — it's an already-paid settlement, so it goes to accounts review. Would you like me to file it? Say yes, or press 1.");
      }

      if (e.state === 'ended') {
        if (p.intent === 'goodbye' || p.intent === 'unknown' || p.intent === 'greeting') {
          return result(p.intent, GOODBYE_TEXT);
        }
        if (p.intent === 'claim' || p.intent === 'status' || p.order_id) {
          // A brand-new request on the same call starts a fresh request.
          e.intent = null;
          e.orderId = null;
          resetOrderState();
          e.outcome = null;
          e.state = 'start';
          e.lastCalc = null;
        } else {
          return result(p.intent, GOODBYE_TEXT);
        }
      }

      if (e.state === 'need_confirm') {
        var changed = mergeParsed(p);
        if (changed) return result(p.intent, advance());
        if (p.intent === 'confirm') return result('confirm', filePending());
        if (p.intent === 'deny') {
          e.pending = null;
          clearClaimSlotsKeepOutcome();
          e.outcome = 'cancelled';
          e.state = 'open';
          return result('deny', CANCEL_TEXT);
        }
        if (p.intent === 'goodbye') {
          e.pending = null;
          e.outcome = 'cancelled';
          e.state = 'ended';
          return result('goodbye', "Okay, I won't file anything. Thanks for calling NiceFarm.");
        }
        if (p.intent === 'claim' || p.intent === 'status') {
          return result(p.intent, advance());
        }
        return result(p.intent, REPROMPT_CONFIRM);
      }

      if (p.intent === 'goodbye') {
        e.state = 'ended';
        return result('goodbye', GOODBYE_TEXT);
      }

      if (p.intent === 'greeting') {
        return result('greeting', 'Hi! I can check a settlement or file a delivery claim. What do you need? You can also press 1 for a claim, or 2 for settlement status.');
      }

      var changed2 = mergeParsed(p);
      if (p.intent === 'unknown' && !changed2) {
        return result('unknown', "Sorry, I didn't catch that. " + repromptText());
      }
      return result(p.intent, advance());
    };

    e.handleDtmf = function (digit) {
      digit = String(digit);
      trace('dtmf', digit);
      e.transcript.push({ role: 'caller', text: '[keypad ' + digit + ']' });
      if (e.state === 'need_confirm') {
        if (digit === '1') return result('confirm', filePending());
        if (digit === '2') {
          e.pending = null;
          clearClaimSlotsKeepOutcome();
          e.outcome = 'cancelled';
          e.state = 'open';
          return result('deny', CANCEL_TEXT);
        }
        return result('dtmf', 'Press 1 to file, or 2 to cancel.');
      }
      if (e.state === 'start' || e.state === 'open') {
        if (digit === '1') {
          e.intent = 'claim';
          e.state = 'need_order';
          trace('intent', 'claim (keypad 1)');
          return result('claim', orderQuestion());
        }
        if (digit === '2') {
          e.intent = 'status';
          e.state = 'need_order';
          trace('intent', 'status (keypad 2)');
          return result('status', orderQuestion());
        }
        return result('dtmf', 'Press 1 for a claim, or 2 for settlement status.');
      }
      if (e.state === 'need_order') {
        if (!/^[0-9]$/.test(digit)) return result('dtmf', 'Please use the number keys for the order number.');
        e.dtmfBuffer += digit;
        if (e.dtmfBuffer.length < 4) {
          return result('dtmf', '');
        }
        var id = 'NF-' + e.dtmfBuffer;
        e.dtmfBuffer = '';
        e.orderId = id;
        trace('slot', 'order_id=' + id + ' (keypad)');
        return result('dtmf', advance());
      }
      return result('dtmf', '');
    };

    e.snapshot = function () {
      return {
        state: e.state,
        intent: e.intent,
        orderId: e.orderId,
        order: e.order,
        slots: e.slots,
        pending: e.pending ? { kind: e.pending.kind, calc: e.pending.calc } : null,
        ticket: e.ticket,
        tickets: e.tickets.slice(),
        outcome: e.outcome,
        lastCalc: e.lastCalc,
        transcript: e.transcript.slice(),
        trace: e.trace.slice()
      };
    };

    return e;
  }

  // ---------------------------------------------------------------- scenario runner (shared by test harnesses)

  function runScenario(dataset, scenario) {
    var store = { seq: 0 };
    var engine = createEngine(dataset, { store: store, callId: 'scenario-' + scenario.id });
    engine.greeting();
    var turns = [];
    for (var i = 0; i < scenario.turns.length; i++) {
      var t = scenario.turns[i];
      var r;
      if (Object.prototype.hasOwnProperty.call(t, 'dtmf')) r = engine.handleDtmf(t.dtmf);
      else r = engine.handleUtterance(t.say);
      turns.push({ state: r.state, intent: r.intent, reply: r.reply });
    }
    return {
      id: scenario.id,
      turns: turns,
      final_state: engine.state,
      outcome: engine.outcome,
      ticket: engine.ticket,
      tickets: engine.tickets,
      lastCalc: engine.lastCalc
    };
  }

  var api = {
    createEngine: createEngine,
    parseUtterance: parseUtterance,
    computeClaim: computeClaim,
    runScenario: runScenario,
    normalize: normalize,
    formatWon: formatWon,
    formatDate: formatDate,
    halfUp: halfUp,
    round2: round2,
    GREETING: GREETING
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ClaimLineEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
