/* MoneyLock Settlement Analyst — Nebius Token Factory (BYOK static demo)
 *
 * Deterministic verdicts come from the published batch snapshot
 * (data/lots.json, computed by the MoneyLock verdict engine
 * moneylock/verdict/v1). The LLM only explains them:
 *   - it never computes or changes a verdict or an amount
 *   - every answer quotes the facts pack we send it
 */
(function () {
  "use strict";

  var NEBIUS_BASE = "https://api.tokenfactory.nebius.com/v1";
  var STORE_KEY = "moneylock-nebius-v1";
  var FALLBACK_MODELS = [
    "meta-llama/Meta-Llama-3.1-70B-Instruct",
    "Qwen/Qwen2.5-72B-Instruct",
    "deepseek-ai/DeepSeek-V3",
    "meta-llama/Meta-Llama-3.1-8B-Instruct"
  ];

  var SYSTEM_PROMPT = [
    "당신은 좋은농장(NiceFarm) 머니락(MoneyLock)의 정산 심사 보조 AI입니다.",
    "입력으로 주어지는 JSON은 합성 시연 배치의 결정론적 판정 엔진(moneylock/verdict/v1) 결과입니다.",
    "반드시 지킬 규칙:",
    "1) 판정(PASS/REVIEW/HOLD/CONFLICT)과 금액·비율은 제공된 값만 인용하고, 새로 계산하거나 바꾸지 마십시오.",
    "2) 제공되지 않은 거래처명·인물·실적·수치를 지어내지 마십시오. 자료에 없으면 '자료에 없음'이라고 쓰십시오.",
    "3) 한국어 비즈니스 문체로 간결하게 답하십시오. 금액은 '원' 단위와 쉼표를 그대로 쓰십시오.",
    "4) 이 데이터는 실제 정산·대출·투자 권유가 아닌 합성 데모임을 필요한 경우 밝히십시오."
  ].join("\n");

  var state = {
    data: null,
    key: "",
    model: "",
    models: FALLBACK_MODELS.slice(),
    busy: false,
    lastRaw: ""
  };

  var els = {};

  function $(id) { return document.getElementById(id); }

  function won(n) {
    if (typeof n !== "number" || !isFinite(n)) return "-";
    return Math.round(n).toLocaleString("ko-KR") + "원";
  }

  function pct(x) {
    if (typeof x !== "number" || !isFinite(x)) return "-";
    return (Math.round(x * 1000) / 10).toFixed(1) + "%";
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function setState(node, text, kind) {
    node.textContent = text;
    node.className = "state " + (kind || "state-idle");
  }

  function loadSaved() {
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (saved && typeof saved.key === "string") state.key = saved.key;
      if (saved && typeof saved.model === "string" && saved.model) state.model = saved.model;
    } catch (err) {
      /* localStorage can be unavailable (private mode); ignore */
    }
  }

  function saveKey() {
    try {
      if (els.remember.checked && state.key) {
        window.localStorage.setItem(STORE_KEY, JSON.stringify({ key: state.key, model: state.model }));
      } else {
        window.localStorage.removeItem(STORE_KEY);
      }
    } catch (err) { /* ignore */ }
  }

  // ---------- rendering ----------

  function renderSummary() {
    var t = state.data.totals;
    els.summary.innerHTML = "";
    var cards = [
      { k: "출하 건", v: t.lots + "건", s: "합성 시연 배치" },
      { k: "청구 합계", v: won(t.invoiced), s: "5건 합계" },
      { k: "PASS 청구", v: won(t.passInvoiced), s: t.byVerdict.PASS + "건 · 선지급 대상" },
      { k: "자동 보류", v: won(t.heldInvoiced), s: "전체의 " + pct(t.heldShare) + " · " + (t.lots - t.byVerdict.PASS) + "건" },
      { k: "선지급 가능", v: won(t.advanceAmount), s: "PASS 입금액의 50%" }
    ];
    cards.forEach(function (c) {
      var box = el("div", "stat");
      box.appendChild(el("p", "k", c.k));
      box.appendChild(el("p", "v", c.v));
      box.appendChild(el("p", "s", c.s));
      els.summary.appendChild(box);
    });
  }

  function renderRows() {
    els.rows.innerHTML = "";
    state.data.lots.forEach(function (entry) {
      var lot = entry.lot;
      var verdict = entry.verdict;
      var tr = el("tr");

      tr.appendChild(el("td", "lot-id", lot.id));
      tr.appendChild(el("td", "", lot.item));
      var inv = el("td", "num", won(verdict.amounts.invoiced));
      tr.appendChild(inv);
      tr.appendChild(el("td", "num", won(verdict.amounts.collected)));
      var tdV = el("td");
      tdV.appendChild(el("span", "v v-" + verdict.verdict, verdict.verdict));
      tr.appendChild(tdV);
      tr.appendChild(el("td", "codes", verdict.reasonCodes.join(", ")));
      var tdBtn = el("td");
      var btn = el("button", "btn btn-mini", "이 건 메모");
      btn.type = "button";
      btn.addEventListener("click", function () { runMemo(lot.id); });
      tdBtn.appendChild(btn);
      tr.appendChild(tdBtn);

      els.rows.appendChild(tr);
    });
  }

  function renderModels() {
    els.modelSelect.innerHTML = "";
    state.models.forEach(function (id) {
      var opt = document.createElement("option");
      opt.value = id;
      opt.textContent = id;
      if (id === state.model) opt.selected = true;
      els.modelSelect.appendChild(opt);
    });
    if (!state.model && state.models.length) {
      state.model = state.models[0];
      els.modelSelect.value = state.model;
    }
  }

  function showOutput(who, text, meta) {
    els.output.innerHTML = "";
    els.output.appendChild(el("p", "who", who));
    els.output.appendChild(el("pre", "answer", text));
    if (meta) {
      els.output.appendChild(el("p", "who", meta));
    }
  }

  function showRaw(raw) {
    if (!raw) return;
    var details = document.createElement("details");
    details.appendChild(el("summary", "", "모델에 보낸 사실 자료(JSON) 보기"));
    details.appendChild(el("pre", "raw", raw));
    els.output.appendChild(details);
  }

  // ---------- facts pack ----------

  function buildFacts(scopeLotId) {
    var d = state.data;
    var lots = d.lots.filter(function (entry) {
      return !scopeLotId || entry.lot.id === scopeLotId;
    }).map(function (entry) {
      var lot = entry.lot;
      var v = entry.verdict;
      return {
        lotId: lot.id,
        item: lot.item,
        buyer: lot.buyer,
        shipped: lot.shipped,
        quantityKg: lot.quantityKg,
        priorAvgVolumeKg: lot.priorAvgVolumeKg,
        unitContract: lot.unitContract,
        unitActual: lot.unitActual,
        invoiced: v.amounts.invoiced,
        collected: v.amounts.collected,
        deduction: v.amounts.deduction,
        deductionNote: lot.deductionNote,
        dispute: v.amounts.dispute,
        offset: v.amounts.offset,
        unsettled: v.amounts.unsettled,
        expectedDeposit: v.amounts.expectedDeposit,
        ledgerGap: v.amounts.ledgerGap,
        verdict: v.verdict,
        reasonCodes: v.reasonCodes,
        reasons: v.reasons.map(function (r) { return r.text; }),
        ratios: v.ratios,
        advance: v.advance,
        evidence: lot.evidence.map(function (e) {
          return { doc: e.doc, state: e.state, note: e.note };
        })
      };
    });

    return {
      ruleVersion: d.ruleVersion,
      batch: d.batch,
      totals: d.totals,
      lots: lots
    };
  }

  // ---------- Nebius Token Factory API ----------

  function nebiusHeaders() {
    return {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + state.key
    };
  }

  function fetchModels() {
    return window.fetch(NEBIUS_BASE + "/models", {
      method: "GET",
      headers: { "Authorization": "Bearer " + state.key }
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (body) {
          throw new Error("모델 목록 요청 실패 (" + res.status + "): " + String(body).slice(0, 240));
        });
      }
      return res.json();
    }).then(function (json) {
      var ids = [];
      if (json && Array.isArray(json.data)) {
        json.data.forEach(function (item) {
          if (item && typeof item.id === "string") ids.push(item.id);
        });
      }
      if (ids.length) {
        state.models = ids.sort();
        if (ids.indexOf(state.model) === -1) state.model = ids[0];
        renderModels();
      }
      return ids;
    });
  }

  function chat(messages) {
    var body = {
      model: state.model,
      messages: messages,
      temperature: 0.2,
      max_tokens: 1200,
      stream: false
    };
    var started = Date.now();
    return window.fetch(NEBIUS_BASE + "/chat/completions", {
      method: "POST",
      headers: nebiusHeaders(),
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.text().then(function (text) {
        if (!res.ok) {
          throw new Error("Token Factory 응답 오류 (" + res.status + "): " + text.slice(0, 300));
        }
        var json;
        try { json = JSON.parse(text); }
        catch (err) { throw new Error("응답 JSON 해석 실패: " + text.slice(0, 200)); }
        var content = "";
        if (json && json.choices && json.choices[0] && json.choices[0].message) {
          content = String(json.choices[0].message.content || "").trim();
        }
        if (!content) throw new Error("모델이 빈 응답을 반환했습니다.");
        return {
          content: content,
          usage: json.usage || null,
          model: json.model || state.model,
          ms: Date.now() - started
        };
      });
    });
  }

  function runModel(task, facts) {
    if (state.busy) return;
    state.busy = true;
    els.usage.textContent = "생성 중…";
    els.usage.className = "state state-busy";

    var factsText = JSON.stringify(facts);
    var messages = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: task + "\n\n[사실 자료 JSON]\n" + factsText }
    ];

    chat(messages).then(function (out) {
      var usage = out.usage
        ? " · 토큰 prompt " + out.usage.prompt_tokens + " / completion " + out.usage.completion_tokens
        : "";
      showOutput(
        "Nebius Token Factory · " + out.model,
        out.content,
        "응답 시간 " + (out.ms / 1000).toFixed(1) + "초" + usage
      );
      showRaw(factsText);
      els.usage.textContent = "완료";
      els.usage.className = "state state-ok";
      state.busy = false;
    }).catch(function (err) {
      els.usage.textContent = "오류";
      els.usage.className = "state state-err";
      var fallback = demoMemo(task, facts);
      showOutput(
        "데모 템플릿(규칙 기반) — Token Factory 호출 실패: " + String(err.message || err).slice(0, 200),
        fallback,
        "API 키·모델·한도를 확인한 뒤 다시 시도해 주세요. 아래 메모는 규칙 엔진 값만으로 만든 템플릿입니다."
      );
      state.busy = false;
    });
  }

  // ---------- rule-based fallback (no network) ----------

  function demoMemo(task, facts) {
    var lines = [];
    lines.push("[배치 요약]");
    lines.push("- 배치: " + facts.batch.id + " · 기준 시각 " + facts.batch.asOf);
    lines.push("- 청구 " + won(facts.totals.invoiced) + " · PASS " + won(facts.totals.passInvoiced) +
      " · 자동 보류 " + won(facts.totals.heldInvoiced) + "(" + pct(facts.totals.heldShare) + ")");
    lines.push("- 선지급 가능 " + won(facts.totals.advanceAmount) + " (PASS 건 입금액의 50%)");
    lines.push("");
    facts.lots.forEach(function (lot) {
      lines.push("[" + lot.lotId + "] " + lot.item + " · " + lot.verdict);
      lines.push("  청구 " + won(lot.invoiced) + " / 입금 " + won(lot.collected) + " / 사유 " + lot.reasonCodes.join(", "));
      lot.reasons.forEach(function (reason) { lines.push("  - " + reason); });
    });
    return lines.join("\n");
  }

  // ---------- actions ----------

  function memoTask(lotId) {
    if (lotId) {
      return "출하 번호 " + lotId + " 건에 대해 금융사 제출용 정산 심사 메모를 작성하십시오. " +
        "형식: 제목 1줄 / 판정과 금액 / 판정 사유 / 확인이 필요한 증빙 / 권고 1문장.";
    }
    return "이 배치 전체에 대해 금융사 제출용 정산 심사 메모를 작성하십시오. " +
      "형식: 제목 1줄 / 핵심 요약 3~5개 불릿(청구·PASS·자동 보류·선지급 가능 금액 포함) / " +
      "유의 건(HOLD·REVIEW·CONFLICT) 각 1줄 / 권고 1문장.";
  }

  function hasKey() { return typeof state.key === "string" && state.key.trim().length > 0; }

  function runMemo(lotId) {
    if (!state.data) return;
    var facts = buildFacts(lotId || null);
    if (!hasKey()) {
      showOutput(
        "데모 템플릿(규칙 기반 · API 키 없음)",
        demoMemo(memoTask(lotId), facts),
        "Nebius Token Factory 키를 입력하면 같은 사실 자료를 모델이 한국어 심사 메모로 씁니다."
      );
      els.usage.textContent = "데모 모드";
      els.usage.className = "state state-idle";
      return;
    }
    runModel(memoTask(lotId), facts);
  }

  function runAsk(question) {
    if (!state.data) return;
    var q = String(question || "").trim();
    if (!q) return;
    var facts = buildFacts(null);
    if (!hasKey()) {
      showOutput(
        "데모 모드 — 질문: " + q,
        "API 키가 없어 모델 질의응답은 실행되지 않습니다. 아래는 규칙 엔진 값으로 만든 배치 요약입니다.\n\n" +
          demoMemo(q, facts),
        "Nebius Token Factory 키를 입력하면 이 질문에 모델이 답합니다."
      );
      return;
    }
    var task = "다음 질문에 사실 자료 JSON만 근거로 답하십시오. 자료에 없는 내용은 '자료에 없음'이라고 쓰십시오.\n\n질문: " + q;
    runModel(task, facts);
  }

  function connect() {
    var key = els.apiKey.value.trim();
    if (!key) {
      els.connMsg.textContent = "API 키를 입력해 주세요.";
      els.connMsg.className = "msg err";
      return;
    }
    state.key = key;
    state.model = els.modelSelect.value || state.model;
    els.connMsg.textContent = "연결 확인 중…";
    els.connMsg.className = "msg";
    setState(els.connState, "연결 확인 중…", "state-busy");

    fetchModels().then(function (ids) {
      saveKey();
      els.connMsg.textContent = ids.length
        ? "연결 성공 · 모델 " + ids.length + "개를 불러왔습니다. 현재 모델: " + state.model
        : "연결 성공 · 모델 목록이 비어 있어 기본 목록을 사용합니다.";
      els.connMsg.className = "msg ok";
      setState(els.connState, "연결됨 · " + state.model, "state-ok");
    }).catch(function (err) {
      els.connMsg.textContent = String(err.message || err);
      els.connMsg.className = "msg err";
      setState(els.connState, "연결 실패", "state-err");
    });
  }

  function forgetKey() {
    state.key = "";
    els.apiKey.value = "";
    els.remember.checked = false;
    try { window.localStorage.removeItem(STORE_KEY); } catch (err) { /* ignore */ }
    els.connMsg.textContent = "저장된 키를 지웠습니다.";
    els.connMsg.className = "msg";
    setState(els.connState, "키 미입력 · 데모 모드", "state-idle");
  }

  function init() {
    els = {
      summary: $("summary"),
      rows: $("lot-rows"),
      output: $("output"),
      usage: $("usage"),
      apiKey: $("api-key"),
      modelSelect: $("model-select"),
      remember: $("remember-key"),
      connState: $("conn-state"),
      connMsg: $("conn-msg"),
      askForm: $("ask-form"),
      askInput: $("ask-input")
    };

    loadSaved();
    if (state.key) {
      els.apiKey.value = state.key;
      els.remember.checked = true;
      setState(els.connState, "키 저장됨 · 연결 확인 필요", "state-idle");
    }
    renderModels();
    els.modelSelect.value = state.model;

    $("btn-connect").addEventListener("click", connect);
    $("btn-forget").addEventListener("click", forgetKey);
    $("btn-memo-batch").addEventListener("click", function () { runMemo(null); });
    els.askForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      runAsk(els.askInput.value);
    });
    els.modelSelect.addEventListener("change", function () {
      state.model = els.modelSelect.value;
      saveKey();
    });

    window.fetch("./data/lots.json").then(function (res) {
      if (!res.ok) throw new Error("데이터 파일을 불러오지 못했습니다 (" + res.status + ")");
      return res.json();
    }).then(function (data) {
      state.data = data;
      renderSummary();
      renderRows();
    }).catch(function (err) {
      els.summary.textContent = "데이터 로드 실패: " + String(err.message || err);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
