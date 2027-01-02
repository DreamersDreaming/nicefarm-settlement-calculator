/* ============================================================
   solana.js — Solana Devnet 온체인 증빙 (Memo 프로그램) 연동
   - 검증 결과 SHA-256 해시 생성
   - 내장 Devnet 지갑(지갑 설치 불필요) / Phantom·Solflare 연결
   - explorer.solana.com 링크 생성, 온체인 해시 재검증
   ============================================================ */
(function (global) {
  'use strict';
  var ML = global.ML;
  var D = ML.data;

  /* Devnet 전용 데모 지갑 — 실제 자산 없음. 심사위원 즉시 테스트용. */
  var DEMO_SECRET = [24, 92, 189, 89, 46, 148, 175, 182, 147, 129, 111, 190, 131, 210, 135, 112, 163, 245, 15, 24, 202, 217, 29, 139, 236, 230, 62, 163, 66, 57, 30, 234, 73, 189, 101, 39, 73, 140, 123, 148, 86, 176, 193, 184, 36, 62, 83, 168, 168, 84, 154, 85, 189, 187, 254, 115, 139, 60, 42, 84, 204, 55, 188, 152];

  var state = {
    web3: null,
    connection: null,
    demoKeypair: null,
    demoBalance: null,
    mode: 'demo',
    wallet: { provider: null, pubkey: null, balance: null, name: null },
    anchors: [],
    currentKey: 'batch',
    payloadStr: '',
    hash: '',
    memo: '',
    sending: false,
    lastSlot: null
  };

  function hasWeb3() { return !!(global.solanaWeb3 && global.solanaWeb3.Connection); }
  function short(a) { return a ? a.slice(0, 4) + '…' + a.slice(-4) : '—'; }
  function fmt(n) { return Number(n).toLocaleString('ko-KR'); }
  function explorerTx(sig) { return D.explorer + '/tx/' + sig + '?cluster=devnet'; }
  function explorerAddr(addr) { return D.explorer + '/address/' + addr + '?cluster=devnet'; }

  /* ── 앵커 정의 ───────────────────────────────────────── */
  function buildAnchors() {
    var pass = D.lots.filter(function (l) { return l.status === 'PASS'; });
    var all = D.lots;
    var passSum = pass.reduce(function (s, l) { return s + l.claim; }, 0);
    var heldSum = all.filter(function (l) { return l.status !== 'PASS'; }).reduce(function (s, l) { return s + l.claim; }, 0);

    var list = [{
      key: 'batch', kind: 'BATCH', id: 'ML-2026-1205-01',
      label: '정산 배치 요약 · 5건 2,047만 원',
      status: 'PASS', amount: passSum,
      payload: {
        v: 'moneylock-proof/1',
        kind: 'batch',
        batch: 'ML-2026-1205-01',
        payeeRef: 'S-FARM-CONSORTIUM',
        lots: all.map(function (l) {
          return {
            lot: l.id,
            status: l.status,
            claim: l.claim,
            deduction: l.deduction,
            dispute: l.dispute,
            offset: l.offset,
            settled: l.claim - l.deduction - l.dispute - l.offset
          };
        }),
        totals: { claim: 20470000, passed: passSum, held: heldSum },
        asOf: D.asOf
      }
    }];

    all.forEach(function (l) {
      list.push({
        key: 'lot:' + l.id, kind: 'LOT', id: l.id,
        label: 'LOT ' + l.id + ' · ' + l.status + ' (' + fmt(l.claim) + '원)',
        status: l.status,
        amount: l.claim - l.deduction - l.dispute - l.offset,
        payload: {
          v: 'moneylock-proof/1',
          kind: 'lot',
          lot: l.id,
          status: l.status,
          claim: l.claim,
          deduction: l.deduction,
          dispute: l.dispute,
          offset: l.offset,
          settled: l.claim - l.deduction - l.dispute - l.offset,
          evidence: { verified: l.evidence.filter(function (e) { return e.state === 'match'; }).length, total: l.evidence.length },
          asOf: D.asOf
        }
      });
    });

    list.push({
      key: 'escrow', kind: 'ESCROW', id: D.escrow.id,
      label: '에스크로 해제 기록 · ' + fmt(D.escrow.amount) + '원',
      status: 'RELEASED', amount: D.escrow.amount,
      payload: ML.triplelock.getEscrowRecord()
    });

    state.anchors = list;
  }

  function currentAnchor() {
    syncEscrowAnchor();
    return state.anchors.filter(function (a) { return a.key === state.currentKey; })[0] || state.anchors[0];
  }

  /* 에스크로 상태(잠금·해제)는 실시간으로 바뀌므로 해시 직전에 payload를 동기화한다. */
  function syncEscrowAnchor() {
    var a = state.anchors.filter(function (x) { return x.key === 'escrow'; })[0];
    if (!a) return;
    try {
      var rec = ML.triplelock.getEscrowRecord();
      a.payload = rec;
      a.status = rec.released ? 'RELEASED' : 'LOCKED';
      a.amount = rec.amount;
      a.label = '에스크로 ' + (rec.released ? '해제 완료' : '잠금 상태') + ' · ' + fmt(rec.amount) + '원';
      var opt = document.querySelector('#anchorSelect option[value="escrow"]');
      if (opt) opt.textContent = a.label;
    } catch (e) { }
  }

  function buildMemo(a) {
    return 'MONEYLOCK/v1|KIND=' + a.kind + '|ID=' + a.id + '|STATUS=' + a.status + '|AMT=' + a.amount + '|SHA256=' + state.hash;
  }

  /* ── 해시 계산·표시 ──────────────────────────────────── */
  function refreshHash() {
    var a = currentAnchor();
    if (!a) return Promise.resolve();
    state.payloadStr = JSON.stringify(a.payload, null, 2);
    return ML.sha256.hex(state.payloadStr).then(function (h) {
      state.hash = h;
      state.memo = buildMemo(a);
      document.getElementById('payloadPre').textContent = state.payloadStr;
      document.getElementById('payloadBytes').textContent = new TextEncoder().encode(state.payloadStr).length + ' bytes';
      document.getElementById('hashValue').textContent = h;
      document.getElementById('hashFoot').innerHTML = '<span>SHA-256 · ' + ML.sha256.engine + '</span><span>' + fmt(state.payloadStr.length) + '자 입력</span>';
      document.getElementById('memoPre').textContent = state.memo;
      document.getElementById('memoBytes').textContent = new TextEncoder().encode(state.memo).length + ' / 566 bytes';
      return h;
    });
  }

  function renderAnchorSelect() {
    var sel = document.getElementById('anchorSelect');
    sel.innerHTML = state.anchors.map(function (a) {
      return '<option value="' + a.key + '">' + a.label + '</option>';
    }).join('');
    sel.value = state.currentKey;
  }

  function selectAnchor(key) {
    if (!state.anchors.filter(function (a) { return a.key === key; }).length) return;
    state.currentKey = key;
    document.getElementById('anchorSelect').value = key;
    refreshHash();
  }

  /* ── 연결 ────────────────────────────────────────────── */
  function initConnection() {
    if (!hasWeb3()) {
      document.getElementById('chainBadge').innerHTML = '<span class="cb-main">web3.js 미로드</span><span class="cb-sub">로컬 번들 확인 필요</span>';
      return;
    }
    state.web3 = global.solanaWeb3;
    state.connection = new state.web3.Connection(D.rpc, 'confirmed');
    try { state.demoKeypair = state.web3.Keypair.fromSecretKey(Uint8Array.from(DEMO_SECRET)); }
    catch (e) { console.warn('demo keypair', e); }

    document.getElementById('demoAddr').textContent = state.demoKeypair ? state.demoKeypair.publicKey.toBase58() : '—';

    // 네트워크 상태 (사이드바 + 배지)
    state.connection.getSlot('confirmed').then(function (slot) {
      state.lastSlot = slot;
      setNet(true, slot);
    }).catch(function () { setNet(false, null); });
    refreshBalance();
  }

  function setNet(ok, slot) {
    var dot = document.getElementById('netDot');
    dot.className = 'dot ' + (ok ? 'is-live' : 'is-down');
    document.getElementById('netSlot').textContent = slot ? '#' + String(slot).slice(-6) : '—';
    document.getElementById('netSub').textContent = ok ? 'api.devnet.solana.com 정상' : 'RPC 연결 실패';
    var badge = document.getElementById('chainBadge');
    if (badge) badge.innerHTML = '<span class="cb-main">SOLANA DEVNET · ' + (ok ? 'LIVE' : 'OFFLINE') + '</span>'
      + '<span class="cb-sub">' + (slot ? 'slot ' + slot : 'api.devnet.solana.com') + '</span>';
  }

  function refreshBalance() {
    if (!state.connection || !state.demoKeypair) return Promise.resolve();
    return state.connection.getBalance(state.demoKeypair.publicKey).then(function (lamports) {
      state.demoBalance = lamports;
      var el = document.getElementById('demoBalance');
      el.textContent = (lamports / 1e9).toFixed(4) + ' SOL';
      el.style.color = lamports > 0 ? '' : '#b3261e';
      var warn = document.getElementById('demoWarn');
      if (warn) {
        if (lamports < 5000) {
          warn.hidden = false;
          warn.innerHTML = '<b>내장 지갑 잔액 0 SOL — 수수료용 Devnet SOL이 필요합니다</b>'
            + '아래 <b>Faucet에서 SOL 받기</b>를 누르면 주소가 복사됩니다. faucet.solana.com에 붙여넣고 <b>Confirm Airdrop</b>을 누르면 1~2 SOL을 받습니다(GitHub 로그인 없이도 가능, 실제 자산 아님). 지갑이 있으면 Phantom·Solflare로 연결해 바로 기록할 수도 있습니다.';
        } else { warn.hidden = true; }
      }
      return lamports;
    }).catch(function () { return null; });
  }

  /* ── 전송 ────────────────────────────────────────────── */
  function memoInstruction(payer, text) {
    var w3 = state.web3;
    return new w3.TransactionInstruction({
      keys: [{ pubkey: payer, isSigner: true, isWritable: true }],
      programId: new w3.PublicKey(D.programId),
      data: new TextEncoder().encode(text)
    });
  }

  function setTxResult(kind, title, rows, links) {
    var box = document.getElementById('txResult');
    box.hidden = false;
    box.className = 'tx-result' + (kind === 'bad' ? ' is-bad' : '');
    box.innerHTML = '<div class="tr-head">' + (kind === 'bad' ? '⚠️' : '✅') + ' ' + title + '</div>'
      + rows.map(function (r) { return '<div class="tr-row"><span>' + r[0] + '</span><span class="' + (r[2] || '') + '">' + r[1] + '</span></div>'; }).join('')
      + (links || '');
  }

  function sendDemo() {
    var w3 = state.web3;
    if (!state.demoKeypair) throw new Error('데모 지갑을 만들 수 없습니다.');
    var kp = state.demoKeypair;
    var conn = state.connection;

    return conn.getBalance(kp.publicKey).then(function (lamports) {
      if (lamports < 5000) {
        throw { code: 'NO_SOL', message: '내장 데모 지갑에 Devnet SOL이 없습니다(잔액 ' + (lamports / 1e9).toFixed(4) + ' SOL).' };
      }
      var tx = new w3.Transaction().add(memoInstruction(kp.publicKey, state.memo));
      return w3.sendAndConfirmTransaction(conn, tx, [kp], { commitment: 'confirmed' });
    }).then(function (sig) {
      return waitConfirmed(sig).then(function (info) { return { sig: sig, info: info }; });
    });
  }

  function sendWithWallet() {
    var w3 = state.web3;
    var provider = state.wallet.provider;
    var pk = state.wallet.pubkey;
    if (!provider || !pk) throw new Error('지갑이 연결되지 않았습니다.');
    var conn = state.connection;

    return conn.getLatestBlockhash('confirmed').then(function (bh) {
      var tx = new w3.Transaction().add(memoInstruction(pk, state.memo));
      tx.feePayer = pk;
      tx.recentBlockhash = bh.blockhash;
      return provider.signAndSendTransaction(tx);
    }).then(function (res) {
      var sig = res && res.signature ? res.signature : res;
      return waitConfirmed(sig).then(function (info) { return { sig: sig, info: info }; });
    });
  }

  function waitConfirmed(sig) {
    var conn = state.connection;
    var started = Date.now();
    return new Promise(function (resolve) {
      (function poll() {
        conn.getSignatureStatuses([sig]).then(function (r) {
          var st = r && r.value && r.value[0];
          if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized' || st.err === null)) {
            if (st.err) return resolve({ err: st.err });
            return conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
              .then(function (tx) { resolve({ status: st, tx: tx }); })
              .catch(function () { resolve({ status: st, tx: null }); });
          }
          if (Date.now() - started > 45000) return resolve({ status: null, tx: null, timeout: true });
          setTimeout(poll, 1500);
        }).catch(function () {
          if (Date.now() - started > 45000) return resolve({ status: null, tx: null, timeout: true });
          setTimeout(poll, 2000);
        });
      })();
    });
  }

  function anchor() {
    if (state.sending) return;
    var a = currentAnchor();
    state.sending = true;
    var btn = document.getElementById('btnAnchor');
    btn.disabled = true;
    var original = btn.innerHTML;
    btn.innerHTML = '<span class="chain-glyph">◌</span> Devnet 전송 중…';
    document.getElementById('txResult').hidden = true;

    ML.triplelock.log('info', 'anchor(' + a.kind + '=' + a.id + ') → memo tx 준비 · hash=' + state.hash.slice(0, 16) + '…');

    var run = function () {
      try {
        return state.mode === 'demo' ? sendDemo() : sendWithWallet();
      } catch (e) { return Promise.reject(e); }
    };

    Promise.resolve().then(run).then(function (res) {
      var sig = res.sig;
      var slot = res.info && res.info.status ? res.info.status.slot : (res.info && res.info.tx ? res.info.tx.slot : null);
      setTxResult('good', 'Devnet 기록 완료', [
        ['대상', a.kind + ' · ' + a.id],
        ['SHA-256', state.hash.slice(0, 24) + '…', 'sig'],
        ['서명', sig, 'sig'],
        ['슬롯', slot ? String(slot) : '확인 중'],
        ['방식', state.mode === 'demo' ? '내장 Devnet 지갑' : '지갑 연결 (' + (state.wallet.name || 'wallet') + ')']
      ], '<div class="tr-row"><span>익스플로러</span><a href="' + explorerTx(sig) + '" target="_blank" rel="noopener">' + explorerTx(sig) + '</a></div>');
      addHistory({ sig: sig, kind: a.kind, id: a.id, hash: state.hash, mode: state.mode, slot: slot });
      ML.triplelock.log('ok', 'memo tx confirmed · sig=' + short(sig) + ' · slot=' + (slot || '?'));
      ML.app.toast('Solana Devnet에 해시를 기록했습니다 · ' + short(sig));
      document.getElementById('verifySig').value = sig;
      refreshBalance();
    }).catch(function (err) {
      var code = err && err.code;
      var msg = (err && err.message) || String(err);
      if (code === 'NO_SOL') {
        setTxResult('bad', 'Devnet SOL이 부족합니다', [
          ['안내', '내장 지갑에 수수료용 SOL이 없습니다. Faucet에서 이 주소로 SOL을 받은 뒤 다시 시도해 주세요.'],
          ['주소', state.demoKeypair.publicKey.toBase58(), 'sig'],
          ['Faucet', 'https://faucet.solana.com (Devnet 선택)', 'sig']
        ], '<div class="tr-row"><span>바로가기</span><a href="https://faucet.solana.com/" target="_blank" rel="noopener">faucet.solana.com</a></div>');
        ML.triplelock.log('bad', 'anchor failed · demo wallet has no SOL');
      } else {
        var hint = /User rejected|reject/i.test(msg) ? '지갑에서 서명을 거부했습니다.'
          : /blockhash|not found|simulation failed/i.test(msg) ? '지갑 네트워크가 Devnet인지 확인해 주세요. (Phantom → 설정 → 네트워크 → Devnet)'
            : msg;
        setTxResult('bad', '기록 실패', [['사유', hint], ['방식', state.mode === 'demo' ? '내장 Devnet 지갑' : '지갑 연결']]);
        ML.triplelock.log('bad', 'anchor failed · ' + String(msg).slice(0, 160));
      }
    }).then(function () {
      state.sending = false;
      btn.disabled = false;
      btn.innerHTML = original;
    });
  }

  /* ── 히스토리 ────────────────────────────────────────── */
  var HIST_KEY = 'ml_onchain_history_v1';

  function loadHistory() {
    try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch (e) { return []; }
  }
  function saveHistory(list) {
    try { localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, 12))); } catch (e) { }
  }
  function addHistory(item) {
    var list = loadHistory();
    list.unshift(Object.assign({ at: new Date().toISOString() }, item));
    saveHistory(list);
    renderHistory();
  }
  function renderHistory() {
    var list = loadHistory();
    var ul = document.getElementById('historyList');
    document.getElementById('histCount').textContent = list.length + '건';
    if (!list.length) { ul.innerHTML = '<li class="hist-empty">아직 기록된 트랜잭션이 없습니다.</li>'; return; }
    ul.innerHTML = list.map(function (h) {
      var t = new Date(h.at);
      var hh = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
      return '<li><div class="h-top"><span class="h-lot">' + h.kind + ' · ' + h.id + '</span><span>' + hh + '</span></div>'
        + '<div class="h-sig">' + h.hash.slice(0, 18) + '… · <a href="' + explorerTx(h.sig) + '" target="_blank" rel="noopener">' + h.sig.slice(0, 10) + '…' + h.sig.slice(-6) + '</a></div></li>';
    }).join('');
  }

  /* ── 온체인 해시 검증 ────────────────────────────────── */
  function verify(sig) {
    sig = (sig || '').trim();
    var box = document.getElementById('verifyResult');
    if (!sig) {
      box.hidden = false; box.className = 'result-banner warn';
      box.innerHTML = '<b>서명을 입력해 주세요</b>기록된 트랜잭션 서명을 넣으면 Memo를 다시 읽어 해시를 대조합니다.';
      return;
    }
    box.hidden = false; box.className = 'result-banner info';
    box.innerHTML = '<b>Devnet에서 트랜잭션을 조회하는 중…</b>' + short(sig);
    var conn = state.connection;
    conn.getParsedTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).then(function (tx) {
      if (!tx) throw new Error('트랜잭션을 찾을 수 없습니다 (Devnet · 확정 전이거나 서명 오류).');
      var memo = null;
      var ixs = (tx.transaction.message.instructions || []).concat(((tx.meta || {}).innerInstructions || []).reduce(function (acc, inner) { return acc.concat(inner.instructions || []); }, []));
      ixs.forEach(function (ix) {
        if (ix.program === 'spl-memo' || ix.programId === D.programId) memo = ix.parsed || memo;
      });
      if (!memo && tx.meta && tx.meta.logMessages) {
        tx.meta.logMessages.forEach(function (l) { var m = l.match(/Memo \(len \d+\): "(.*)"$/); if (m) memo = m[1]; });
      }
      if (!memo) throw new Error('이 트랜잭션에는 Memo가 없습니다.');
      var onchainHash = (memo.match(/SHA256=([0-9a-f]{64})/) || [])[1] || '';
      var idm = memo.match(/ID=([^|]+)/);
      var kindm = memo.match(/KIND=([^|]+)/);
      var anchorKey = null;
      if (idm) {
        var found = state.anchors.filter(function (a) { return a.id === idm[1] && (!kindm || a.kind === kindm[1]); })[0];
        if (found) anchorKey = found.key;
      }
      var p = anchorKey ? ML.solanaUI.hashOf(anchorKey) : Promise.resolve(state.hash);
      return p.then(function (localHash) {
        var matched = onchainHash && onchainHash.toLowerCase() === String(localHash).toLowerCase();
        var when = tx.blockTime ? new Date(tx.blockTime * 1000).toLocaleString('ko-KR') : '—';
        box.className = 'result-banner ' + (matched ? 'good' : 'bad');
        box.innerHTML = '<b>' + (matched ? '온체인 해시 일치 — 위변조 없음' : '해시 불일치 — 데이터가 변경되었을 수 있습니다') + '</b>'
          + 'Memo <code>' + escapeHtml(memo) + '</code><br />'
          + '온체인 ' + escapeHtml(short(onchainHash)) + ' · 로컬 ' + escapeHtml(short(localHash)) + ' · 블록시각 ' + when + '<br />'
          + '슬롯 ' + tx.slot + ' · <a href="' + explorerTx(sig) + '" target="_blank" rel="noopener">explorer에서 보기</a>';
      });
    }).catch(function (err) {
      box.className = 'result-banner bad';
      box.innerHTML = '<b>조회 실패</b>' + escapeHtml(err.message || String(err));
    });
  }

  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

  var hashCache = {};
  function hashOf(key) {
    if (key === 'escrow') hashCache = {};
    if (hashCache[key]) return Promise.resolve(hashCache[key]);
    var a = state.anchors.filter(function (x) { return x.key === key; })[0];
    if (!a) return Promise.resolve('');
    if (key === 'escrow') syncEscrowAnchor();
    return ML.sha256.hex(JSON.stringify(a.payload, null, 2)).then(function (h) { hashCache[key] = h; return h; });
  }

  /* ── 지갑 연결 ───────────────────────────────────────── */
  function getProvider() {
    if (global.phantom && global.phantom.solana && global.phantom.solana.isPhantom) return { p: global.phantom.solana, name: 'Phantom' };
    if (global.solflare && global.solflare.isSolflare) return { p: global.solflare, name: 'Solflare' };
    if (global.solana && global.solana.isPhantom) return { p: global.solana, name: 'Phantom' };
    if (global.solana && global.solana.isSolflare) return { p: global.solana, name: 'Solflare' };
    return null;
  }

  function connectWallet() {
    var found = getProvider();
    var hint = document.getElementById('walletHint');
    if (!found) {
      hint.innerHTML = '브라우저에서 <b>Phantom</b> 또는 <b>Solflare</b> 확장 프로그램을 찾지 못했습니다. 설치 후 새로고침하거나, <b>내장 Devnet 지갑</b>으로 테스트하세요.';
      hint.style.color = '#b3261e';
      ML.triplelock.log('warn', 'wallet provider not found');
      return;
    }
    found.p.connect().then(function (res) {
      var pk = (res && res.publicKey) || found.p.publicKey;
      state.wallet.provider = found.p;
      state.wallet.pubkey = new state.web3.PublicKey(pk.toString());
      state.wallet.name = found.name;
      document.getElementById('walletState').textContent = found.name + ' 연결됨';
      document.getElementById('walletAddr').textContent = state.wallet.pubkey.toBase58();
      document.getElementById('btnDisconnect').disabled = false;
      document.getElementById('walletHint').style.color = '';
      document.getElementById('walletHint').innerHTML = '네트워크가 <b>Devnet</b>인지 확인하세요. (Phantom → 설정 → 개발자 설정 → 네트워크 변경)';
      ML.triplelock.log('ok', 'wallet connected · ' + found.name + ' ' + short(state.wallet.pubkey.toBase58()));
      return state.connection.getBalance(state.wallet.pubkey).then(function (l) {
        state.wallet.balance = l;
        document.getElementById('walletNet').textContent = (l / 1e9).toFixed(4) + ' SOL (Devnet)';
      });
    }).catch(function (e) {
      document.getElementById('walletHint').textContent = '지갑 연결이 취소되었거나 실패했습니다: ' + (e.message || e);
      ML.triplelock.log('bad', 'wallet connect failed');
    });
  }

  /* ── 초기화 ──────────────────────────────────────────── */
  function init() {
    buildAnchors();
    renderAnchorSelect();
    initConnection();
    renderHistory();
    refreshHash();

    document.getElementById('anchorSelect').addEventListener('change', function () { selectAnchor(this.value); });
    document.getElementById('btnRehash').addEventListener('click', function () {
      hashCache = {};
      refreshHash().then(function () { ML.app.toast('해시를 다시 계산했습니다 (동일 payload → 동일 해시)'); });
    });
    document.getElementById('btnAnchor').addEventListener('click', anchor);
    document.getElementById('btnRefreshBalance').addEventListener('click', function () { refreshBalance(); ML.app.toast('잔액을 새로고침했습니다'); });
    document.getElementById('btnConnect').addEventListener('click', connectWallet);
    document.getElementById('btnDisconnect').addEventListener('click', function () {
      if (state.wallet.provider && state.wallet.provider.disconnect) state.wallet.provider.disconnect();
      state.wallet = { provider: null, pubkey: null, balance: null, name: null };
      document.getElementById('walletState').textContent = '연결되지 않음';
      document.getElementById('walletAddr').textContent = '—';
      document.getElementById('walletNet').textContent = '—';
      document.getElementById('btnDisconnect').disabled = true;
      ML.triplelock.log('info', 'wallet disconnected');
    });
    document.getElementById('btnVerify').addEventListener('click', function () { verify(document.getElementById('verifySig').value); });
    document.getElementById('verifySig').addEventListener('keydown', function (e) { if (e.key === 'Enter') verify(this.value); });

    Array.prototype.forEach.call(document.querySelectorAll('.mode-tab'), function (tab) {
      tab.addEventListener('click', function () {
        state.mode = tab.getAttribute('data-mode');
        Array.prototype.forEach.call(document.querySelectorAll('.mode-tab'), function (t) {
          var on = t === tab;
          t.classList.toggle('is-active', on);
          t.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        document.getElementById('paneDemo').classList.toggle('is-active', state.mode === 'demo');
        document.getElementById('paneWallet').classList.toggle('is-active', state.mode === 'wallet');
      });
    });

    document.getElementById('faucetLink').addEventListener('click', function () {
      var addr = state.demoKeypair ? state.demoKeypair.publicKey.toBase58() : '';
      if (addr && navigator.clipboard) navigator.clipboard.writeText(addr).then(function () { ML.app.toast('데모 지갑 주소를 복사했습니다 · Faucet에 붙여넣으세요'); }).catch(function () { });
    });

    document.getElementById('btnNewKey').addEventListener('click', function () {
      if (!hasWeb3()) return;
      state.demoKeypair = state.web3.Keypair.generate();
      document.getElementById('demoAddr').textContent = state.demoKeypair.publicKey.toBase58();
      refreshBalance();
      ML.triplelock.log('info', 'new demo keypair generated · ' + short(state.demoKeypair.publicKey.toBase58()));
      ML.app.toast('새 Devnet 키페어를 생성했습니다 (세션 한정, 새로고침 시 초기화)');
    });

    // 사이드바 slot 주기 갱신
    setInterval(function () {
      if (!state.connection) return;
      state.connection.getSlot('confirmed').then(function (s) { state.lastSlot = s; setNet(true, s); }).catch(function () { setNet(false, null); });
    }, 30000);
  }

  function onEscrowReleased() {
    selectAnchor('escrow');
    ML.app.toast('에스크로 해제 기록이 준비되었습니다 · 온체인 증빙 탭에서 Devnet에 남기세요');
  }

  ML.solanaUI = {
    init: init,
    selectAnchor: selectAnchor,
    onEscrowReleased: onEscrowReleased,
    verify: verify,
    hashOf: hashOf,
    state: state,
    explorerTx: explorerTx
  };
})(window);
