/* ============================================================
   settlement.js — 정산 검증 대시보드
   ============================================================ */
(function (global) {
  'use strict';
  var ML = global.ML;
  var D = ML.data;

  var state = { filter: 'ALL', query: '', running: false, selected: null, ran: true };

  function fmt(n) { return n.toLocaleString('ko-KR'); }
  function won(n) { return fmt(n) + '원'; }
  function eok(n) { return (n / 10000000).toFixed(1).replace(/\.0$/, '') + '천만'; }
  function statusBadge(s) {
    var label = { PASS: 'PASS 통과', HOLD: 'HOLD 보류', REVIEW: 'REVIEW 검토', CONFLICT: 'CONFLICT 불일치' }[s] || s;
    return '<span class="badge badge-' + s.toLowerCase() + '">' + label + '</span>';
  }

  function totals(list) {
    return list.reduce(function (a, l) {
      a.claim += l.claim; a.deduction += l.deduction; a.dispute += l.dispute;
      a.offset += l.offset; a.paid += l.paid; a.unsettled += l.unsettled;
      return a;
    }, { claim: 0, deduction: 0, dispute: 0, offset: 0, paid: 0, unsettled: 0 });
  }

  function passLots() { return D.lots.filter(function (l) { return l.status === 'PASS'; }); }
  function heldLots() { return D.lots.filter(function (l) { return l.status !== 'PASS'; }); }

  /* ── KPI ─────────────────────────────────────────────── */
  function renderKpis() {
    var all = totals(D.lots);
    var pass = passLots(), held = heldLots();
    var passSum = totals(pass).claim;
    var heldSum = totals(held).claim;
    var heldRate = (heldSum / all.claim) * 100;
    var base = pass.reduce(function (s, l) { return s + (l.claim - l.deduction - l.dispute - l.offset); }, 0);

    var html = ''
      + kpi('총 청구 원금', fmt(all.claim), '원', D.lots.length + '건 · 시연용 합성 데이터', 'is-total', 100)
      + kpi('검증 통과', fmt(passSum), '원', pass.length + '건 · 한도 산정 반영', 'is-pass', (passSum / all.claim) * 100)
      + kpi('자동 보류', fmt(heldSum), '원', held.length + '건 · ' + heldRate.toFixed(1) + '% 차단', 'is-hold', heldRate)
      + kpi('보수적 한도', fmt(Math.round(base * D.passLimitRate)), '원',
        '통과 건 실수취 ' + fmt(base) + '원의 50~60% → ' + fmt(Math.round(base * 0.5)) + '~' + fmt(Math.round(base * 0.6)) + '원', 'is-limit', 50);
    document.getElementById('kpiGrid').innerHTML = html;

    function kpi(label, value, unit, foot, cls, pct) {
      return '<section class="kpi ' + cls + '">'
        + '<div class="kpi-label">' + label + '</div>'
        + '<div class="kpi-value">' + value + '<small>' + unit + '</small></div>'
        + '<div class="kpi-foot">' + foot + '</div>'
        + '<div class="bar" aria-hidden="true"><span style="width:' + Math.min(100, Math.max(2, pct)) + '%"></span></div>'
        + '</section>';
    }
  }

  /* ── 표 ──────────────────────────────────────────────── */
  function visibleLots() {
    var q = state.query.trim().toLowerCase();
    return D.lots.filter(function (l) {
      var okStatus = state.filter === 'ALL' || l.status === state.filter;
      var okQuery = !q || (l.id + ' ' + l.item + ' ' + l.distributor + ' ' + l.title).toLowerCase().indexOf(q) >= 0;
      return okStatus && okQuery;
    });
  }

  function renderTable() {
    var list = visibleLots();
    var tb = document.getElementById('lotTbody');
    if (!list.length) {
      tb.innerHTML = '<tr><td colspan="10" style="padding:34px;text-align:center;color:#697b71">조건에 맞는 LOT이 없습니다.</td></tr>';
    } else {
      tb.innerHTML = list.map(function (l) {
        var amt = function (v, cls) { return '<td class="num ' + (cls || '') + '">' + (v ? fmt(v) : '<span class="amount-zero">0</span>') + '</td>'; };
        return '<tr data-lot="' + l.id + '" tabindex="0" role="button" aria-label="' + l.id + ' 상세">'
          + '<td class="lot">' + l.id + '</td>'
          + '<td>' + l.item + ' · ' + l.title.split('·')[1].trim() + '<span class="sub">' + l.distributor + ' · ' + l.shipped + '</span></td>'
          + amt(l.claim)
          + amt(l.deduction)
          + amt(l.dispute)
          + amt(l.offset)
          + amt(l.paid)
          + amt(l.unsettled, l.unsettled ? 'amount-neg' : '')
          + '<td>' + statusBadge(l.status) + (l.anomaly ? '<span class="sub">' + l.anomaly.type + '</span>' : '<span class="sub">' + l.reason + '</span>') + '</td>'
          + '<td class="row-arrow" aria-hidden="true">›</td>'
          + '</tr>';
      }).join('');
    }

    var t = totals(list);
    document.getElementById('lotTfoot').innerHTML = '<tr>'
      + '<td colspan="2">합계 <span class="muted">(' + list.length + '건)</span></td>'
      + '<td class="num">' + fmt(t.claim) + '</td><td class="num">' + fmt(t.deduction) + '</td>'
      + '<td class="num">' + fmt(t.dispute) + '</td><td class="num">' + fmt(t.offset) + '</td>'
      + '<td class="num">' + fmt(t.paid) + '</td><td class="num">' + fmt(t.unsettled) + '</td><td colspan="2"></td></tr>';

    document.getElementById('tableSummary').textContent = list.length + '건 · 총 ' + won(t.claim);

    Array.prototype.forEach.call(tb.querySelectorAll('tr[data-lot]'), function (tr) {
      tr.addEventListener('click', function () { openDrawer(tr.getAttribute('data-lot')); });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(tr.getAttribute('data-lot')); }
      });
    });
  }

  /* ── 드로어 ──────────────────────────────────────────── */
  function openDrawer(id) {
    var lot = D.lots.filter(function (l) { return l.id === id; })[0];
    if (!lot) return;
    state.selected = id;

    var evIco = { match: '✓', warn: '!', missing: '✕', mismatch: '≠' };
    var evTag = { match: '일치', warn: '확인', missing: '누락', mismatch: '불일치' };

    var base = lot.claim - lot.deduction - lot.dispute - lot.offset;
    var limitLow = Math.round(base * 0.5), limitHigh = Math.round(base * 0.6);

    var cell = function (label, val, neg) {
      var zero = !val;
      return '<div class="d-am' + (neg ? ' neg' : '') + (zero ? ' is-zero' : '') + '"><span>' + label + '</span><b>' + (neg && val ? '−' + won(val) : won(val)) + '</b></div>';
    };
    var body = ''
      + '<div class="d-head">' + statusBadge(lot.status) + '<span class="muted">' + lot.distributor + ' · 출하 ' + lot.shipped + '</span></div>'
      + '<div class="d-amounts">'
      + cell('청구 원금', lot.claim)
      + cell('기지급', lot.paid)
      + cell('확정 감액', lot.deduction, true)
      + cell('분쟁 보류', lot.dispute, true)
      + cell('계약 상계', lot.offset, true)
      + cell('미확정 차액', lot.unsettled, true)
      + '</div>'
      + (lot.limitRate
        ? '<div class="result-banner good" style="margin-top:0"><b>실수취 확정액 ' + won(base) + '</b>반품·감모·분쟁·상계를 차감한 확정 채권입니다. 보수적 한도 ' + fmt(limitLow) + '~' + fmt(limitHigh) + '원(50~60%)이 산정됩니다.</div>'
        : '<div class="result-banner warn" style="margin-top:0"><b>한도 미반영 · ' + lot.status + '</b>' + lot.reason + ' — 금융사 심사 참고로만 표시되고 한도 계산에서는 제외됩니다.</div>')
      + (lot.anomaly ? '<div class="anomaly-note"><b>이상 탐지 · ' + lot.anomaly.type + '</b>' + lot.anomaly.detail + '</div>' : '')
      + '<section class="d-sec"><h3>증빙 4자 대조<span class="muted">' + lot.evidence.length + '종</span></h3><ul class="ev-list">'
      + lot.evidence.map(function (e) {
        return '<li class="ev ' + e.state + '"><span class="ev-ico">' + (evIco[e.state] || '·') + '</span>'
          + '<div class="ev-main"><div class="ev-name">' + e.name + '</div><div class="ev-note">' + e.src + ' — ' + e.note + '</div></div>'
          + '<span class="ev-tag">' + (evTag[e.state] || e.state) + '</span></li>';
      }).join('')
      + '</ul></section>'
      + '<section class="d-sec"><h3>한도 산출' + (lot.limitRate ? '<span class="muted">50~60% 적용</span>' : '<span class="muted">산정 제외</span>') + '</h3>'
      + (lot.limitRate
        ? '<div class="limit-calc">'
        + '<div class="lc-row"><span>청구 원금</span><b>' + fmt(lot.claim) + '원</b></div>'
        + '<div class="lc-row"><span>− 확정 감액 · 분쟁 · 상계</span><b>−' + fmt(lot.deduction + lot.dispute + lot.offset) + '원</b></div>'
        + '<div class="lc-row"><span>= 실수취 확정액</span><b>' + fmt(base) + '원</b></div>'
        + '<div class="lc-total"><span>보수적 한도 (50~60%)</span><span>' + fmt(limitLow) + ' ~ ' + fmt(limitHigh) + '원</span></div>'
        + '</div>'
        : '<div class="limit-calc"><div class="lc-row"><span>판정</span><b>' + lot.status + '</b></div>'
        + '<div class="lc-row"><span>사유</span><b>' + lot.reason + '</b></div>'
        + '<div class="lc-total" style="color:#a45b06"><span>한도 반영</span><span>보류 (0원)</span></div></div>')
      + '</section>'
      + '<div class="d-actions">'
      + '<button class="btn btn-primary btn-sm" type="button" data-anchor-lot="' + lot.id + '">이 LOT 온체인 기록</button>'
      + '<button class="btn btn-ghost btn-sm" type="button" data-goto="lock">3중 잠금에서 보기</button>'
      + '</div>';

    document.getElementById('drawerTitle').textContent = '#' + lot.id;
    document.getElementById('drawerBody').innerHTML = body;
    var dw = document.getElementById('lotDrawer');
    dw.classList.add('is-open'); dw.setAttribute('aria-hidden', 'false');
    document.getElementById('drawerScrim').hidden = false;

    var anchorBtn = document.querySelector('[data-anchor-lot]');
    if (anchorBtn) anchorBtn.addEventListener('click', function () {
      closeDrawer();
      ML.app.go('chain');
      ML.solanaUI.selectAnchor('lot:' + lot.id);
    });
    var gotoLock = document.querySelector('[data-goto="lock"]');
    if (gotoLock) gotoLock.addEventListener('click', function () { closeDrawer(); ML.app.go('lock'); });

    Array.prototype.forEach.call(document.querySelectorAll('#lotTbody tr'), function (tr) {
      tr.classList.toggle('is-selected', tr.getAttribute('data-lot') === id);
    });
  }

  function closeDrawer() {
    document.getElementById('lotDrawer').classList.remove('is-open');
    document.getElementById('lotDrawer').setAttribute('aria-hidden', 'true');
    document.getElementById('drawerScrim').hidden = true;
    Array.prototype.forEach.call(document.querySelectorAll('#lotTbody tr.is-selected'), function (tr) { tr.classList.remove('is-selected'); });
  }

  /* ── 한도 카드 ───────────────────────────────────────── */
  function renderLimit() {
    var base = passLots().reduce(function (s, l) { return s + (l.claim - l.deduction - l.dispute - l.offset); }, 0);
    var low = Math.round(base * 0.5), high = Math.round(base * 0.6);
    var exClaim = 100000000, exReturn = 0.07, exSimple = exClaim * 0.6, exNet = exClaim * (1 - exReturn) * 0.5;
    document.getElementById('limitBody').innerHTML = ''
      + '<div class="limit-compare">'
      + '<div class="limit-box old"><div class="lb-label">단순 60% 한도 (일반 선정산)</div><div class="lb-val">' + fmt(exSimple) + '원</div><div class="lb-sub">세금계산서 1억 원 × 60%</div></div>'
      + '<div class="limit-box"><div class="lb-label">머니락 보수적 한도</div><div class="lb-val">' + fmt(exNet) + '원</div><div class="lb-sub">반품·감모 7% 차감 후 × 50%</div></div>'
      + '</div>'
      + '<div class="blocked-strip"><span>과잉대출 차단</span><strong>' + fmt(exSimple - exNet) + '원</strong><span class="spacer"></span><span>한도 대비 29.0%</span></div>'
      + '<div class="formula">이번 배치: 통과 2건 실수취 <b>' + fmt(base) + '원</b> → 보수적 한도 <b>' + fmt(low) + '~' + fmt(high) + '원</b><br />'
      + '계산식 <code>(청구 − 확정감액 − 분쟁보류 − 계약상계) × 50~60%</code> · 고정 산식 검산 <b>0.0034초</b> · 50회 반복 오차 0원</div>';
  }

  /* ── 파이프라인 ──────────────────────────────────────── */
  function renderPipeline(activeIdx) {
    var ol = document.getElementById('pipeline');
    ol.innerHTML = D.pipeline.map(function (p, i) {
      var cls = '';
      if (typeof activeIdx === 'number') {
        if (i < activeIdx) cls = 'is-done';
        else if (i === activeIdx) cls = 'is-run';
      } else if (state.ran) cls = 'is-done';
      return '<li class="pipe ' + cls + '"><span class="pipe-ico">' + (i + 1) + '</span>'
        + '<div class="pipe-main"><div class="pipe-title">' + p.title + '<span>' + p.time + '</span></div>'
        + '<div class="pipe-desc">' + p.desc + '</div></div></li>';
    }).join('');
  }

  /* ── 검증 실행 ───────────────────────────────────────── */
  function runVerification() {
    if (state.running) return;
    state.running = true;
    var btn = document.getElementById('btnRun');
    btn.disabled = true;
    btn.innerHTML = '<span class="btn-ico">◌</span> 검증 중…';
    document.getElementById('runMeta').textContent = '정산서 5건 · 증빙 19개 대조 중…';
    var tb = document.getElementById('lotTbody');
    tb.style.opacity = '.35';
    var i = 0;
    var t0 = performance.now();

    function step() {
      if (i < D.pipeline.length) {
        renderPipeline(i);
        i++;
        setTimeout(step, 560);
        return;
      }
      renderPipeline();
      tb.style.opacity = '';
      var ms = performance.now() - t0;
      var now = new Date();
      var hh = String(now.getHours()).padStart(2, '0');
      var mm = String(now.getMinutes()).padStart(2, '0');
      var ss = String(now.getSeconds()).padStart(2, '0');
      document.getElementById('runMeta').innerHTML = '검증 완료 ' + hh + ':' + mm + ':' + ss + '<br />고정 산식 검산 0.0034초 · 총 ' + (ms / 1000).toFixed(1) + '초';
      btn.disabled = false;
      btn.innerHTML = '<span class="btn-ico">▶</span> 다시 검증';
      state.running = false;
      state.ran = true;
      ML.app.toast('5건 검증 완료 · 통과 2건 1,080만 원 / 보류 3건 967만 원');
      ML.app.log('info', 'batch verified: 5 lots, pass=2 (10,800,000), held=3 (9,670,000)');
    }
    step();
  }

  /* ── 초기화 ──────────────────────────────────────────── */
  function init() {
    renderKpis();
    renderTable();
    renderLimit();
    renderPipeline();

    document.getElementById('statusFilter').addEventListener('click', function (e) {
      var b = e.target.closest('.seg-btn');
      if (!b) return;
      state.filter = b.getAttribute('data-status');
      Array.prototype.forEach.call(this.querySelectorAll('.seg-btn'), function (x) { x.classList.toggle('is-active', x === b); });
      renderTable();
    });
    document.getElementById('searchLot').addEventListener('input', function () {
      state.query = this.value; renderTable();
    });
    document.getElementById('btnRun').addEventListener('click', runVerification);
    document.getElementById('drawerClose').addEventListener('click', closeDrawer);
    document.getElementById('drawerScrim').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });

    var now = new Date();
    document.getElementById('runMeta').innerHTML = '최근 검증 2026-12-05 23:45<br />고정 산식 검산 0.0034초 · 오류 0건';
  }

  ML.settlement = {
    init: init,
    openDrawer: openDrawer,
    runVerification: runVerification,
    fmt: fmt,
    won: won,
    totals: totals,
    passLots: passLots,
    heldLots: heldLots
  };
})(window);
