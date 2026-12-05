/* ============================================================
   app.js — 화면 전환 · 공통 유틸 · 부트스트랩
   ============================================================ */
(function (global) {
  'use strict';
  var ML = global.ML;
  var VIEWS = { dashboard: 'view-dashboard', lock: 'view-lock', chain: 'view-chain', guide: 'view-guide' };

  function go(name) {
    if (!VIEWS[name]) name = 'dashboard';
    Object.keys(VIEWS).forEach(function (k) {
      var el = document.getElementById(VIEWS[k]);
      if (el) el.classList.toggle('is-active', k === name);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item'), function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-nav') === name);
    });
    if (global.history && history.replaceState) history.replaceState(null, '', '#' + name);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 3600);
  }

  function log(kind, text) {
    if (ML.triplelock && ML.triplelock.log) ML.triplelock.log(kind, text);
  }

  function copyText(text, label) {
    if (!text) return;
    var done = function () { toast((label || '복사했습니다') + ' · ' + String(text).slice(0, 18) + (String(text).length > 18 ? '…' : '')); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallback(text, done); });
    } else fallback(text, done);
  }
  function fallback(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { }
    document.body.removeChild(ta);
  }

  function boot() {
    try { ML.settlement.init(); } catch (e) { console.error('settlement init', e); }
    try { ML.triplelock.init(); } catch (e) { console.error('triplelock init', e); }
    try { ML.solanaUI.init(); } catch (e) { console.error('solana init', e); }

    Array.prototype.forEach.call(document.querySelectorAll('[data-nav]'), function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        go(b.getAttribute('data-nav'));
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-copy]'), function (b) {
      b.addEventListener('click', function () {
        var el = document.getElementById(b.getAttribute('data-copy'));
        if (el) copyText(el.textContent.trim(), '주소를 복사했습니다');
      });
    });

    document.getElementById('btnPrint').addEventListener('click', function () { window.print(); });

    var initial = (location.hash || '').replace('#', '');
    if (VIEWS[initial]) go(initial);
    else go('dashboard');

    // 키보드 단축키: 1~4 화면 전환 (발표 편의)
    document.addEventListener('keydown', function (e) {
      if (e.target.matches('input,select,textarea')) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      var map = { '1': 'dashboard', '2': 'lock', '3': 'chain', '4': 'guide' };
      if (map[e.key]) go(map[e.key]);
    });

    console.log('[MoneyLock] demo ready · web3=' + (global.solanaWeb3 ? 'loaded' : 'missing') + ' · sha256=' + ML.sha256.engine);
  }

  ML.app = { go: go, toast: toast, log: log, copy: copyText };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
