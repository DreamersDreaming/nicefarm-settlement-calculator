/* ============================================================
   triplelock.js — 유통사 담합 방지 3중 잠금 시뮬레이터
   ============================================================ */
(function (global) {
  'use strict';
  var ML = global.ML;
  var D = ML.data;
  var E = D.escrow;

  var state = {
    recipientFixed: true,
    recipientAttempts: 0,
    whitelist: {}, // 지갑 주소 → 등록 여부
    oracles: { nts: true, market: false, logistics: false },
    volumeX: 1,
    priceX: 1,
    frozen: false,
    frozenReason: '',
    released: false,
    releaseSig: null
  };
  state.whitelist[E.payeeWallet] = true;

  var BASE_VOLUME = 1400;     // 평월 출하량(kg)
  var BASE_PRICE = 2000;      // 계약 단가(원/kg)
  var THRESHOLD = 3.0;        // 3배 이상 → 자동 동결

  function fmt(n) { return n.toLocaleString('ko-KR'); }
  function countOracles() {
    return ['nts', 'market', 'logistics'].filter(function (k) { return state.oracles[k]; }).length;
  }
  function oracleOk() { return countOracles() >= 2; }
  function canRelease() { return state.recipientFixed && oracleOk() && !state.frozen && !state.released; }

  /* ── 로그 ────────────────────────────────────────────── */
  function log(kind, text) {
    var box = document.getElementById('programLog');
    if (!box) return;
    var now = new Date();
    var t = [now.getHours(), now.getMinutes(), now.getSeconds()].map(function (n) { return String(n).padStart(2, '0'); }).join(':');
    var lv = { ok: 'OK  ', bad: 'FAIL', warn: 'WARN', info: 'INFO', dim: 'LOG ' }[kind] || 'LOG ';
    var ln = document.createElement('div');
    ln.className = 'ln';
    ln.innerHTML = '<span class="t">' + t + '</span><span class="lv ' + kind + '">' + lv + '</span><span>' + text + '</span>';
    box.appendChild(ln);
    while (box.children.length > 80) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }

  function seedLog() {
    var box = document.getElementById('programLog');
    if (!box) return;
    box.innerHTML = '';
    log('dim', 'program: money_lock_escrow (simulation) · cluster: devnet');
    log('info', 'escrow ' + E.id + ' created · payer=' + short(E.payerWallet) + ' payee=' + short(E.payeeWallet));
    log('ok', 'lock1 recipient committed at creation (immutable) · KYC whitelist verified');
    log('warn', 'lock2 oracle attestations 1/3 · release threshold is 2/3');
    log('ok', 'lock3 anomaly score 0.08 · volume 1.0x / price 1.0x');
  }

  function short(a) { return a ? a.slice(0, 4) + '…' + a.slice(-4) : '—'; }

  /* ── 렌더 ────────────────────────────────────────────── */
  function renderAll() {
    renderEscrowHeader();
    renderRail();
    renderOracles();
    renderSliders();
    renderRelease();
    renderLockStates();
  }

  function renderEscrowHeader() {
    document.getElementById('escrowTag').innerHTML =
      '<span class="et-id">' + E.id + '</span>'
      + '<span class="et-sub">' + E.payer + ' → ' + E.payee + ' · PASS 2건</span>';
    document.getElementById('escrowAmount').textContent = fmt(E.amount) + '원';
    document.getElementById('escrowMeta').textContent = E.payee + ' · LOT ' + E.lots.join(', ');
    document.getElementById('payeeWallet').textContent = E.payeeWallet;
  }

  function renderRail() {
    var o = countOracles();
    var steps = [
      { n: 1, ok: state.recipientFixed, title: '수취인 고정 · KYC', state: state.recipientFixed ? '고정됨 (변경 불가)' : '변경됨' },
      { n: 2, ok: o >= 2, title: '오라클 2-of-3', state: o + '/3 충족' + (o >= 2 ? ' · 통과' : ' · 미달') },
      { n: 3, ok: !state.frozen, title: 'AI 이상탐지', state: state.frozen ? '자동 동결' : '정상 범위' }
    ];
    document.getElementById('lockRail').innerHTML = steps.map(function (s) {
      var cls = s.ok ? 'is-ok' : 'is-block';
      return '<div class="rail-step ' + cls + '"><span class="rail-no">' + (s.ok ? '✓' : '✕') + '</span>'
        + '<div class="rail-main"><div class="rail-title">' + s.title + '</div><div class="rail-state">' + s.state + '</div></div></div>';
    }).join('');
  }

  function renderLockStates() {
    var map = {
      1: state.recipientFixed ? ['고정됨', 'ok'] : ['변경됨', 'block'],
      2: [countOracles() + '/3 · ' + (oracleOk() ? '통과' : '미달'), oracleOk() ? 'ok' : 'block'],
      3: [state.frozen ? '동결' : '정상', state.frozen ? 'block' : 'ok']
    };
    Array.prototype.forEach.call(document.querySelectorAll('[data-lockstate]'), function (el) {
      var v = map[el.getAttribute('data-lockstate')];
      el.textContent = v[0];
      el.className = 'lock-state ' + v[1];
    });
    document.getElementById('lockCard1').classList.toggle('is-block', !state.recipientFixed);
  }

  function renderOracles() {
    document.getElementById('oracleList').innerHTML = D.oracles.map(function (o) {
      var on = !!state.oracles[o.key];
      return '<div class="oracle ' + (on ? 'is-on' : '') + '" data-oracle="' + o.key + '" role="button" tabindex="0" aria-pressed="' + on + '">'
        + '<span class="oracle-sw" aria-hidden="true"></span>'
        + '<div class="oracle-main"><div class="oracle-name">' + o.name + ' <span class="oracle-badge">' + (on ? '검증됨' : '미제출') + '</span></div>'
        + '<div class="oracle-src">' + o.src + '</div>'
        + '<div class="oracle-hash">attestation ' + (on ? o.hash : '—') + '</div></div></div>';
    }).join('');

    Array.prototype.forEach.call(document.querySelectorAll('[data-oracle]'), function (el) {
      var toggle = function () {
        var k = el.getAttribute('data-oracle');
        state.oracles[k] = !state.oracles[k];
        renderAll();
        var o = countOracles();
        if (o >= 2) { setBanner(2, 'good', '오라클 임계 충족 (' + o + '/3)', '외부 제3자 증빙 ' + o + '건이 교차검증되었습니다. 해제 조건 2/3을 충족했습니다.'); log('ok', 'lock2 oracle attestations ' + o + '/3 · threshold met'); }
        else { setBanner(2, 'bad', '해제 거부 — 오라클 ' + o + '/3', '외부 오라클 2개 이상이 일치해야 에스크로가 해제됩니다. 당사자 입고 확인만으로는 부족합니다.'); log('bad', 'lock2 REJECTED · attestations ' + o + '/3 < 2/3 threshold'); }
      };
      el.addEventListener('click', toggle);
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });

    var o = countOracles();
    document.getElementById('oracleCount').textContent = o + '/3';
    var bar = document.getElementById('oracleBar');
    bar.style.width = (o / 3) * 100 + '%';
    bar.classList.toggle('is-met', o >= 2);
  }

  function renderSliders() {
    document.getElementById('volVal').textContent = state.volumeX.toFixed(1) + '×';
    document.getElementById('priceVal').textContent = state.priceX.toFixed(1) + '×';
    document.getElementById('volKg').textContent = fmt(Math.round(BASE_VOLUME * state.volumeX)) + 'kg';
    document.getElementById('priceWon').textContent = fmt(Math.round(BASE_PRICE * state.priceX)) + '원/kg';
    document.getElementById('volRange').classList.toggle('is-alert', state.volumeX >= THRESHOLD);
    document.getElementById('priceRange').classList.toggle('is-alert', state.priceX >= THRESHOLD);
  }

  function renderRelease() {
    var o = countOracles();
    var checks = [
      { ok: state.recipientFixed, label: 'Lock 1 · 수취인 지갑 고정', detail: short(E.payeeWallet) },
      { ok: o >= 2, label: 'Lock 2 · 외부 오라클 교차검증', detail: o + '/3 (2/3 필요)' },
      { ok: !state.frozen, label: 'Lock 3 · AI 이상탐지', detail: state.frozen ? '동결 — 사람 검토 필요' : '정상 범위' }
    ];
    document.getElementById('releaseCheck').innerHTML = checks.map(function (c) {
      return '<li class="' + (c.ok ? 'ok' : 'no') + '"><span class="ck">' + (c.ok ? '✓' : '✕') + '</span>' + c.label + '<b>' + c.detail + '</b></li>';
    }).join('');

    var btn = document.getElementById('btnRelease');
    if (state.released) {
      btn.disabled = true; btn.classList.add('is-done');
      btn.textContent = '지급 완료 · 에스크로 종료 (시뮬레이션)';
      document.getElementById('releaseHint').textContent = '에스크로가 해제되어 산지 지갑으로 지급되었습니다. 이후 변경·재지급은 불가합니다.';
    } else {
      btn.disabled = !canRelease();
      btn.classList.remove('is-done');
      btn.innerHTML = canRelease() ? '에스크로 해제 · 산지 지갑 지급' : '🔒 잠금 조건 미충족 — 해제 불가';
      document.getElementById('releaseHint').textContent = canRelease()
        ? '세 잠금을 모두 통과했습니다. 해제 트랜잭션이 Devnet에 기록됩니다.'
        : (!oracleOk() ? 'Lock 2: 외부 오라클 2개 이상이 일치해야 합니다.'
          : state.frozen ? 'Lock 3: AI가 동결했습니다. 담당자 검토 후 해제할 수 있습니다.'
            : 'Lock 1: 수취인 지갑이 고정되지 않았습니다.');
    }
  }

  function setBanner(n, cls, title, body) {
    var el = document.getElementById('lock' + n + 'Result');
    if (!el) return;
    el.hidden = false;
    el.className = 'result-banner ' + cls;
    el.innerHTML = '<b>' + title + '</b>' + body;
  }

  /* ── Lock 1 ──────────────────────────────────────────── */
  function paymentAddressValid(addr) {
    if (global.solanaWeb3 && global.solanaWeb3.PublicKey) {
      try { new global.solanaWeb3.PublicKey(addr); return true; } catch (e) { return false; }
    }
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr);
  }

  function randomWallet() {
    if (global.solanaWeb3 && global.solanaWeb3.Keypair) {
      return global.solanaWeb3.Keypair.generate().publicKey.toBase58();
    }
    var alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    var s = '';
    for (var i = 0; i < 44; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
    return s;
  }

  function tryRecipientChange(addr, opts) {
    var input = document.getElementById('recipientInput');
    addr = (addr || '').trim();
    if (!addr) { setBanner(1, 'warn', '주소를 입력해 주세요', 'Devnet 지갑 주소를 입력하거나 “제3자 주소 생성”을 눌러 주세요.'); return; }
    if (!paymentAddressValid(addr)) { setBanner(1, 'warn', '주소 형식 오류', 'Solana 주소(base58) 형식이 아닙니다. 입력값 <code>' + escapeHtml(addr.slice(0, 24)) + '</code>'); return; }

    state.recipientAttempts++;
    var whitelisted = !!state.whitelist[addr];
    log('bad', 'lock1 change_recipient(' + short(addr) + ') → REJECTED · RecipientImmutable (Custom 6001)');
    if (whitelisted) {
      setBanner(1, 'bad', '차단됨 · recipient는 이미 확정되었습니다',
        '지갑 <code>' + short(addr) + '</code>는 KYC 화이트리스트에 등록된 지갑이지만, 에스크로 <b>생성 트랜잭션에서 recipient가 확정(immutable)</b>되어 이후 변경은 프로그램이 거부합니다. '
        + '화이트리스트는 <b>생성 시점</b>에만 수취인 자격을 검사합니다. (시도 ' + state.recipientAttempts + '회)');
    } else {
      setBanner(1, 'bad', '차단됨 · KYC 화이트리스트 미등록 지갑',
        '주소 <code>' + short(addr) + '</code>는 KYC 인증·사업자 확인을 거치지 않은 지갑입니다. '
        + '<b>Lock 1</b>이 제3자 지갑으로의 수취인 우회를 즉시 거부했습니다. (에스크로 자금은 산지 지갑에만 해제 가능 · 시도 ' + state.recipientAttempts + '회)');
    }
    renderLockStates();
    var att = document.getElementById('lock1Attempts');
    if (att) att.textContent = state.recipientAttempts;
    if (input) input.value = '';
  }

  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

  /* ── Lock 3 ──────────────────────────────────────────── */
  function onSlider() {
    var before = state.frozen;
    state.volumeX = parseFloat(document.getElementById('volRange').value);
    state.priceX = parseFloat(document.getElementById('priceRange').value);
    var vHit = state.volumeX >= THRESHOLD;
    var pHit = state.priceX >= THRESHOLD;

    if (vHit || pHit) {
      state.frozen = true;
      var parts = [];
      if (vHit) parts.push('출하량 ' + state.volumeX.toFixed(1) + '배 (' + fmt(Math.round(BASE_VOLUME * state.volumeX)) + 'kg)');
      if (pHit) parts.push('단가 ' + state.priceX.toFixed(1) + '배 (' + fmt(Math.round(BASE_PRICE * state.priceX)) + '원/kg)');
      state.frozenReason = parts.join(' · ');
      setBanner(3, 'bad', 'AI 이상탐지 — 에스크로 자동 동결',
        state.frozenReason + ' 는 평월 정상 범위(3.0배 미만)를 벗어났습니다. 스마트 컨트랙트 <code>freeze</code> 플래그가 설정되어 <b>release가 차단</b>됩니다. 자금은 에스크로에 남습니다.');
      if (!before) log('bad', 'lock3 anomaly freeze=true · ' + state.frozenReason + ' → release locked');
      else log('warn', 'lock3 anomaly updated · ' + state.frozenReason);
    } else {
      if (before) {
        state.frozen = false;
        setBanner(3, 'good', '동결 해제 — 정상 범위 복귀',
          '동결 사유가 사라져 출금 락이 해제 조건을 다시 만족합니다.' + (state.released ? '' : ' 담당자 검토 후 해제할 수 있습니다.'));
        log('ok', 'lock3 anomaly cleared · freeze=false');
      } else if (state.frozen === false) {
        setBanner(3, 'good', '정상 범위', '출하량 ' + state.volumeX.toFixed(1) + '배 · 단가 ' + state.priceX.toFixed(1) + '배 — 이상 패턴이 없습니다.');
      }
      state.frozen = false;
    }
    renderAll();
  }

  /* ── 해제 ────────────────────────────────────────────── */
  function release() {
    if (!canRelease()) return;
    var btn = document.getElementById('btnRelease');
    btn.disabled = true;
    btn.textContent = '해제 트랜잭션 서명 중…';
    log('info', 'release(escrow=' + E.id + ') → simulate 3 locks: ok');

    setTimeout(function () {
      state.released = true;
      var sig = null;
      state.releaseSig = sig;
      log('ok', 'lock1 immutable recipient ok · lock2 2-of-3 met · lock3 freeze=false');
      log('ok', 'escrow released · ' + fmt(E.amount) + ' KRW → ' + short(E.payeeWallet) + ' (S 영농조합법인)');
      log('info', 'release_record_hash prepared → 온체인 증빙 탭에서 Devnet Memo 기록');
      renderAll();
      setBannerReleaseDone();
      ML.app.toast('에스크로 해제 · ' + fmt(E.amount) + '원 지급 완료 (시뮬레이션)');
      if (ML.solanaUI && ML.solanaUI.onEscrowReleased) ML.solanaUI.onEscrowReleased();
    }, 950);
  }

  function setBannerReleaseDone() {
    var el = document.getElementById('lock3Result');
    if (el) {
      el.hidden = false; el.className = 'result-banner good';
      el.innerHTML = '<b>에스크로 해제 완료</b>' + fmt(E.amount) + '원이 S 영농조합법인 지갑으로 지급되었습니다. 해제 기록의 SHA-256 해시를 Devnet에 남겨 감사 추적이 가능합니다.';
    }
  }

  /* ── 공개 API ────────────────────────────────────────── */
  function getEscrowRecord() {
    return {
      v: 'moneylock-release/1',
      escrow: E.id,
      payer: E.payer,
      payee: E.payee,
      payeeWallet: E.payeeWallet,
      amount: E.amount,
      lots: E.lots.slice(),
      locks: {
        recipientFixed: state.recipientFixed,
        oraclesMet: countOracles(),
        oracleThreshold: 2,
        anomalyFrozen: state.frozen,
        volumeX: Number(state.volumeX.toFixed(1)),
        priceX: Number(state.priceX.toFixed(1))
      },
      released: state.released,
      asOf: D.asOf
    };
  }

  function scenarioOracles(kind) {
    if (kind === 'all') { state.oracles = { nts: true, market: true, logistics: true }; log('ok', 'scenario: 정상 거래 — 오라클 3/3 제출'); }
    else if (kind === 'nts-only') { state.oracles = { nts: true, market: false, logistics: false }; log('warn', 'scenario: 세금계산서만 제출 — 오라클 1/3'); }
    else { state.oracles = { nts: false, market: false, logistics: false }; log('bad', 'scenario: 당사자 입고확인만 — 오라클 0/3'); }
    renderAll();
    var o = countOracles();
    if (o >= 2) setBanner(2, 'good', '오라클 임계 충족 (' + o + '/3)', '외부 제3자 증빙 ' + o + '건이 교차검증되었습니다. 해제 조건 2/3을 충족했습니다.');
    else setBanner(2, 'bad', '해제 거부 — 오라클 ' + o + '/3', '당사자 둘의 입고 확인만으로는 거래가 성립하지 않습니다. 국세청·공판장·계근 중 2개 이상이 필요합니다.');
  }

  function scenarioAnomaly(kind) {
    if (kind === 'volume') {
      document.getElementById('volRange').value = '3.4';
      document.getElementById('priceRange').value = '1';
    } else if (kind === 'price') {
      document.getElementById('volRange').value = '1';
      document.getElementById('priceRange').value = '3.2';
    } else {
      document.getElementById('volRange').value = '1';
      document.getElementById('priceRange').value = '1';
    }
    onSlider();
  }

  function init() {
    seedLog();
    renderAll();

    document.getElementById('btnRandomWallet').addEventListener('click', function () {
      document.getElementById('recipientInput').value = randomWallet();
    });
    document.getElementById('btnChangeRecipient').addEventListener('click', function () {
      tryRecipientChange(document.getElementById('recipientInput').value);
    });
    document.getElementById('recipientInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') tryRecipientChange(this.value);
    });
    document.getElementById('btnWhitelistedWallet').addEventListener('click', function () {
      var other = randomWallet();
      state.whitelist[other] = true;
      tryRecipientChange(other);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-oracle-scenario]'), function (b) {
      b.addEventListener('click', function () { scenarioOracles(b.getAttribute('data-oracle-scenario')); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-anomaly-scenario]'), function (b) {
      b.addEventListener('click', function () { scenarioAnomaly(b.getAttribute('data-anomaly-scenario')); });
    });
    document.getElementById('volRange').addEventListener('input', onSlider);
    document.getElementById('priceRange').addEventListener('input', onSlider);
    document.getElementById('btnRelease').addEventListener('click', release);
    document.getElementById('btnClearLog').addEventListener('click', seedLog);
  }

  ML.triplelock = {
    init: init,
    log: log,
    getEscrowRecord: getEscrowRecord,
    isReleased: function () { return state.released; },
    state: state
  };
})(window);
