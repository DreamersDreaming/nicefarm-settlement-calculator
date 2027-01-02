#!/usr/bin/env python3
"""Build the static GitHub Pages demo (index.html) from recorded run data.

Inputs (both committed in the repo):
  benchmark/run_scripted/results.json     — retrieval + checker results from a real Meko Cloud run
  benchmark/meko_datapack_evidence.json   — datapack state read back from Meko Cloud

Usage:  python tools/build_demo.py
"""

from __future__ import annotations

import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "index.html"


def main() -> None:
    results = json.loads((ROOT / "benchmark" / "run_scripted" / "results.json").read_text(encoding="utf-8"))
    evidence = json.loads((ROOT / "benchmark" / "meko_datapack_evidence.json").read_text(encoding="utf-8"))

    runs = {}
    for r in results["runs"]:
        runs.setdefault(r["task_id"], {})[r["condition"]] = {
            "agent": r["agent"],
            "agent_id": r["agent_id"],
            "violations": r["violations"],
            "failed": [v["rule"] for v in r["failed_rules"]],
            "failure_details": [{"rule": v["rule"], "title": v["title"], "evidence": v["evidence"]} for v in r["failed_rules"]],
            "passed": r["passed_rules"],
            "claimed": r["claimed_rules"],
            "overclaimed": r["overclaimed"],
            "items": [
                {"source": i["source"], "score": i.get("score"), "text": i["text"][:340]}
                for i in r["context_items"]
            ],
            "token_savings": r.get("token_savings"),
            "match_quality": r.get("match_quality"),
            "code": (ROOT / "benchmark" / "run_scripted" / r["code_file"]).read_text(encoding="utf-8"),
        }
    tasks = {t["id"]: t for t in results["tasks"]}
    mc = evidence["meko_cloud"]
    data = {
        "meta": {
            "run_at": results["run_at"],
            "engine": results["engine"],
            "llm": results["llm"],
            "model": results["model"],
            "datapack_id": mc["datapack_id"],
            "datapack_name": mc["datapack_name"],
        },
        "summary": results["summary"],
        "tasks": tasks,
        "runs": runs,
        "evidence": {
            "documents": mc["documents"],
            "memories": mc["memories"],
            "artifacts": mc["artifacts"][:6],
        },
    }
    html = TEMPLATE.replace("__DATA__", json.dumps(data, ensure_ascii=False))
    OUT.write_text(html, encoding="utf-8")
    print(f"wrote {OUT} ({len(html):,} bytes)")


TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TeamBrain — One Memory, Every Coding Agent | NiceFarm</title>
<meta name="description" content="TeamBrain puts project standards, ADRs and decisions in one Meko datapack so Claude Code and Codex follow the same team memory. HackerEarth ContextCon entry by NiceFarm.">
<style>
  :root{--bg:#0b1220;--panel:#111c2e;--panel2:#16233a;--line:#24344f;--text:#e8eef7;--muted:#93a5bd;--acc:#6ee7b7;--acc2:#7dd3fc;--bad:#fb7185;--warn:#fbbf24;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--text);font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans KR",sans-serif}
  a{color:var(--acc2)}
  .wrap{max-width:1080px;margin:0 auto;padding:0 20px}
  header{padding:44px 0 26px;border-bottom:1px solid var(--line);background:radial-gradient(900px 320px at 12% -10%,rgba(110,231,183,.16),transparent),radial-gradient(700px 300px at 100% 0,rgba(125,211,252,.12),transparent)}
  .kicker{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--acc);font-weight:700}
  h1{font-size:clamp(28px,4.4vw,44px);margin:8px 0 8px;letter-spacing:-.02em;line-height:1.15}
  h2{font-size:20px;margin:0 0 12px}
  h3{font-size:15px;margin:0 0 8px}
  .sub{color:var(--muted);max-width:760px}
  .badge{display:inline-block;font-size:12px;padding:3px 9px;border:1px solid var(--line);border-radius:999px;color:var(--muted);margin-right:6px}
  section{padding:30px 0;border-bottom:1px solid var(--line)}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-top:18px}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
  .card .num{font-size:26px;font-weight:800;letter-spacing:-.02em}
  .card .lbl{color:var(--muted);font-size:12.5px}
  .note{background:#1c2333;border:1px solid #3a3f63;border-left:4px solid var(--warn);border-radius:8px;padding:10px 14px;font-size:13px;color:#cbd5e1;margin:14px 0}
  .flow{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}
  .step{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 14px;font-size:13.5px}
  .step b{color:var(--acc)}
  .step .n{font-family:var(--mono);color:var(--acc2);font-size:12px}
  .tabs{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}
  button.tab{background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:9px;padding:8px 12px;cursor:pointer;font-size:13.5px}
  button.tab.on{border-color:var(--acc);color:var(--acc);background:#10231f}
  .toggle{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden;margin-left:auto}
  .toggle button{background:var(--panel);color:var(--muted);border:0;padding:9px 14px;cursor:pointer;font-size:13.5px}
  .toggle button.on{background:#10231f;color:var(--acc);font-weight:700}
  .row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .grid2{display:grid;grid-template-columns:1.05fr .95fr;gap:16px}
  @media(max-width:860px){.grid2{grid-template-columns:1fr}}
  .panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;min-width:0}
  .ctx{display:flex;flex-direction:column;gap:7px;max-height:420px;overflow:auto}
  .item{background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:12.5px}
  .item .tag{font-family:var(--mono);font-size:11px;padding:1px 6px;border-radius:5px;margin-right:6px}
  .tag.memory{background:#173a33;color:var(--acc)}
  .tag.knowledge_base{background:#152c44;color:var(--acc2)}
  .item .score{float:right;color:var(--muted);font-family:var(--mono);font-size:11px}
  pre{background:#0a1424;border:1px solid var(--line);border-radius:10px;padding:12px;overflow:auto;font:12px/1.55 var(--mono);max-height:460px;margin:0;white-space:pre}
  .rules{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0 4px}
  @media(max-width:600px){.rules{grid-template-columns:repeat(2,1fr)}}
  .rule{border-radius:8px;padding:8px 10px;font-size:12.5px;border:1px solid var(--line);background:var(--panel2)}
  .rule.pass{border-color:#1f6f5c;color:var(--acc)}
  .rule.fail{border-color:#7a2b3a;color:var(--bad)}
  .rule small{display:block;color:var(--muted);font-size:11px;margin-top:2px}
  table{width:100%;border-collapse:collapse;font-size:13.5px}
  th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line)}
  th{color:var(--muted);font-weight:600;font-size:12.5px}
  td.r{text-align:right;font-family:var(--mono)}
  code{font-family:var(--mono);font-size:12.5px;background:#0a1424;padding:1px 5px;border-radius:4px}
  .pill{font-size:11.5px;padding:2px 8px;border-radius:999px;border:1px solid var(--line);color:var(--muted)}
  .pill.bad{border-color:#7a2b3a;color:var(--bad)}
  .pill.good{border-color:#1f6f5c;color:var(--acc)}
  footer{padding:26px 0 44px;color:var(--muted);font-size:13px}
</style>
</head>
<body>
<header>
  <div class="wrap">
    <div class="kicker">HackerEarth ContextCon · Challenge 01 · NiceFarm</div>
    <h1>TeamBrain — One Memory, Every Coding Agent</h1>
    <p class="sub">Claude Code and Codex share one <b>Meko datapack</b>: the project's standards, ADRs and the decisions an agent makes in a session. A decision learned once in one agent's session is recalled by the other agent on its next ticket — with a live decision trace in Meko.</p>
    <div style="margin-top:12px">
      <span class="badge">Python · stdlib only</span><span class="badge">Meko MCP + REST</span><span class="badge">GitHub Pages static demo</span>
    </div>
  </div>
</header>

<div class="wrap">

<section>
  <h2>Live Meko Cloud datapack — what the agents actually share</h2>
  <div class="cards" id="cards"></div>
  <div class="note" id="scriptedNote"></div>
</section>

<section>
  <h2>How the team memory flows</h2>
  <div class="flow">
    <div class="step"><span class="n">01 · CODIFY</span><br><b>Knowledge base</b><br>STANDARDS.md (R1–R6) and five ADRs uploaded to the datapack and indexed by Meko.</div>
    <div class="step"><span class="n">02 · LEARN ONCE</span><br><b>claude_code session</b><br>No ADR exists for order cancellation yet, so the decision is saved with <code>memory_add</code> (ADR-006).</div>
    <div class="step"><span class="n">03 · APPLY EVERYWHERE</span><br><b>codex session</b><br>On the cancel ticket, <code>context_search</code> returns ADR-006 + the six rules; codex writes code that follows them.</div>
    <div class="step"><span class="n">04 · REVIEW</span><br><b>Review agent</b><br>Checks the diff against R1–R6, flags over-claimed citations, and stores the report as a Meko <b>artifact</b>.</div>
    <div class="step"><span class="n">05 · TRACE</span><br><b>Conversations &amp; tokens</b><br>Every turn and model call is stored in the datapack (<code>conversation_add_message</code>, <code>track_token_usage</code>).</div>
  </div>
</section>

<section>
  <div class="row">
    <h2 style="margin:0">Ticket playground</h2>
    <div class="toggle" id="condToggle">
      <button data-cond="baseline">Baseline · no Meko</button>
      <button data-cond="meko" class="on">With Meko</button>
    </div>
  </div>
  <div class="tabs" id="taskTabs"></div>
  <div class="grid2">
    <div class="panel">
      <h3>Context retrieved from Meko <span id="ctxMeta" class="pill"></span></h3>
      <div class="ctx" id="ctxList"></div>
    </div>
    <div>
      <div class="panel" style="margin-bottom:14px">
        <h3>Standards checker result <span id="ruleMeta" class="pill"></span></h3>
        <div class="rules" id="ruleGrid"></div>
        <div id="ruleDetail" class="sub" style="font-size:12.5px"></div>
      </div>
      <div class="panel">
        <h3>Generated module <span id="agentMeta" class="pill"></span></h3>
        <pre id="codeBox"></pre>
      </div>
    </div>
  </div>
</section>

<section>
  <h2>Learn once, apply everywhere — the actual trace</h2>
  <div class="grid2">
    <div class="panel">
      <h3>ADR-006 — saved by <code>claude_code</code> (memory_add)</h3>
      <p id="adrText" class="sub" style="font-size:13.5px"></p>
      <p class="sub" style="font-size:12.5px">Stored in datapack <code id="dpId"></code>. No document, ADR or rule mentions soft-cancel — it only exists as a Meko memory.</p>
    </div>
    <div class="panel">
      <h3>codex's recall on ticket T3 (cancel order)</h3>
      <div id="t3Hits" class="ctx" style="max-height:220px"></div>
    </div>
  </div>
</section>

<section>
  <h2>Before vs after (recorded run)</h2>
  <div class="grid2">
    <div class="panel">
      <table id="summaryTable"></table>
    </div>
    <div class="panel">
      <h3>Datapack contents read back from Meko Cloud</h3>
      <table id="evidenceTable"></table>
      <p class="sub" style="font-size:12.5px;margin-top:8px">Read back with <code>GET /datapacks/{id}/knowledge-bases/documents</code>, the MCP <code>memory_get_all</code> tool and <code>GET /datapacks/{id}/artifacts</code> — see <code>benchmark/meko_datapack_evidence.json</code>.</p>
    </div>
  </div>
</section>

<section style="border-bottom:0">
  <h2>Run it yourself</h2>
  <pre style="max-height:none">git clone https://github.com/DreamersDreaming/nicefarm-settlement-calculator.git
cd nicefarm-settlement-calculator/contextcon-mvp
python3 -m unittest discover -s tests          # 22 tests, offline
python3 -m teambrain --offline demo            # full lifecycle, no key needed
export MEKO_API_KEY=mko_tkn_...                # free key: cloud.mekodata.ai
python3 -m teambrain init                      # create datapack + upload standards & ADRs
python3 -m teambrain learn-once                # claude_code saves ADR-006
python3 -m teambrain bench --live              # before/after with Claude (needs ANTHROPIC_API_KEY)</pre>
</section>

<footer>
  <div>TeamBrain · NiceFarm · HackerEarth ContextCon: Remember Everything (Yugabyte / Meko) · Challenge 01 — One Memory, Every Coding Agent.</div>
  <div style="margin-top:6px"><a href="https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/contextcon-mvp">Source</a> · <a href="./README.md">README</a> · <a href="./docs/ARCHITECTURE.md">Architecture</a> · <a href="./docs/MEKO_USAGE.md">How Meko is used</a> · <a href="./benchmark/run_scripted/RESULTS.md">Benchmark results</a></div>
</footer>
</div>

<script id="data" type="application/json">__DATA__</script>
<script>
const D = JSON.parse(document.getElementById('data').textContent);
const RULE_TITLES = {R1:"Errors are RFC 7807 problem+json with trace_id",R2:"Route handlers named handle_<resource>_<action>",R3:"Pydantic v2 models with extra='forbid'",R4:"Money is integer minor units (cents)",R5:"Order ids carry the ord_ prefix",R6:"DB access via repository functions taking conn"};
let curTask = "T3", curCond = "meko";

function el(tag, cls, html){const e=document.createElement(tag); if(cls) e.className=cls; if(html!==undefined) e.innerHTML=html; return e;}

function renderCards(){
  const ev=D.evidence, sc=D.summary;
  const cards=[
    [D.meta.datapack_name, "Meko datapack (id "+D.meta.datapack_id.slice(0,8)+"…)"],
    [ev.documents.length, "knowledge-base docs indexed (STANDARDS + 5 ADRs)"],
    [ev.memories.length, "memories in the datapack"],
    [sc.baseline.violations_total+" → "+sc.meko.violations_total, "standard violations, baseline → with Meko*"],
  ];
  const box=document.getElementById('cards');
  cards.forEach(([n,l])=>{const c=el('div','card','<div class="num">'+n+'</div><div class="lbl">'+l+'</div>'); box.appendChild(c);});
  document.getElementById('scriptedNote').innerHTML="<b>* Recorded run:</b> retrieval, datapack writes and checker ran against the live <b>Meko Cloud</b> datapack on "+D.meta.run_at+". The coding agent's replies in this recorded run come from the deterministic <code>ScriptedLLM</code> backend (llm: <code>"+D.meta.llm+"</code>), <b>not</b> from a language model — token columns are estimates. Run <code>python -m teambrain bench --live</code> with a funded <code>ANTHROPIC_API_KEY</code> for real model numbers (same prompts, same checker).";
}

function renderTabs(){
  const tabs=document.getElementById('taskTabs');
  Object.keys(D.tasks).forEach(id=>{
    const b=el('button','tab'+(id===curTask?' on':''), id+' · '+D.tasks[id].title);
    b.onclick=()=>{curTask=id; renderTabs(); renderAll();};
    tabs.appendChild(b);
  });
}

function renderAll(){
  const run=D.runs[curTask][curCond];
  const task=D.tasks[curTask];
  // context
  const list=document.getElementById('ctxList'); list.innerHTML='';
  const meta=document.getElementById('ctxMeta');
  if(curCond==='baseline'){ meta.textContent='no Meko context'; list.appendChild(el('div','item','The baseline agent gets only the ticket and repo facts — no team standards, no ADRs, no decisions.')); }
  else {
    meta.textContent=run.items.length+' items · match '+(run.match_quality||'—');
    run.items.forEach(it=>{
      const tag=it.source==='memory'?'memory':'kb';
      const d=el('div','item');
      d.innerHTML='<span class="tag '+it.source+'">'+tag+'</span><span class="score">'+(it.score!=null?Number(it.score).toFixed(2):'')+'</span>'+escapeHtml(it.text);
      list.appendChild(d);
    });
  }
  // rules
  const grid=document.getElementById('ruleGrid'); grid.innerHTML='';
  const failed=new Set(run.failed);
  Object.keys(RULE_TITLES).forEach(r=>{
    const pass=!failed.has(r);
    const det=(run.failure_details||[]).find(x=>x.rule===r);
    grid.appendChild(el('div','rule '+(pass?'pass':'fail'), (pass?'✓ ':'✗ ')+r+'<small>'+(det?escapeHtml(det.evidence):RULE_TITLES[r])+'</small>'));
  });
  document.getElementById('ruleMeta').textContent=run.violations+' violations';
  document.getElementById('ruleMeta').className='pill '+(run.violations?'bad':'good');
  document.getElementById('ruleDetail').innerHTML='Claimed in code header: '+((run.claimed||[]).join(', ')||'—')+(run.overclaimed&&run.overclaimed.length?' · <span style="color:#fb7185">over-claimed: '+run.overclaimed.join(', ')+'</span>':'');
  document.getElementById('agentMeta').textContent=run.agent_id;
  document.getElementById('codeBox').textContent=run.code;
  document.getElementById('codeBox').title=task.ticket;
}

function escapeHtml(s){return String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));}

function renderTrace(){
  document.getElementById('dpId').textContent=D.meta.datapack_id;
  const mem=D.evidence.memories.find(m=>m.kind==='decision');
  document.getElementById('adrText').textContent=mem?mem.text+'…':'(decision memory not found)';
  const hits=D.runs['T3']['meko'].items.filter(i=>i.source==='memory').slice(0,5);
  const box=document.getElementById('t3Hits'); box.innerHTML='';
  hits.forEach((it,i)=>{const d=el('div','item'); d.innerHTML='<b>#'+(i+1)+'</b> <span class="score">'+(it.score!=null?Number(it.score).toFixed(2):'')+'</span>'+escapeHtml(it.text.slice(0,180)); box.appendChild(d);});
}

function renderSummary(){
  const b=D.summary.baseline, m=D.summary.meko;
  const rows=[["Standard violations (total)",b.violations_total,m.violations_total],["Violations per task",b.violations_per_task,m.violations_per_task],["Tasks with 0 violations",b.tasks_with_zero_violations,m.tasks_with_zero_violations],["Over-claimed citations",b.overclaimed_citations,m.overclaimed_citations],["Tokens per task (est. if scripted)",b.tokens_per_task,m.tokens_per_task],["Meko context tokens sent / search (avg)","—",m.context_tokens_sent_avg]];
  let h='<tr><th>Metric</th><th style="text-align:right">Baseline</th><th style="text-align:right">With Meko</th></tr>';
  rows.forEach(r=>{h+='<tr><td>'+r[0]+'</td><td class="r">'+r[1]+'</td><td class="r">'+r[2]+'</td></tr>';});
  document.getElementById('summaryTable').innerHTML=h;
  const kinds={}; D.evidence.memories.forEach(x=>kinds[x.kind]=(kinds[x.kind]||0)+1);
  let e='<tr><th>Datapack content</th><th style="text-align:right">Count</th></tr>';
  e+='<tr><td>Knowledge docs (COMPLETED)</td><td class="r">'+D.evidence.documents.length+'</td></tr>';
  Object.keys(kinds).forEach(k=>{e+='<tr><td>Memories · '+k+'</td><td class="r">'+kinds[k]+'</td></tr>';});
  e+='<tr><td>Artifacts (review reports)</td><td class="r">'+D.evidence.artifacts.length+'+</td></tr>';
  document.getElementById('evidenceTable').innerHTML=e;
}

document.getElementById('condToggle').addEventListener('click',e=>{
  const b=e.target.closest('button'); if(!b) return;
  curCond=b.dataset.cond;
  document.querySelectorAll('#condToggle button').forEach(x=>x.classList.toggle('on',x===b));
  renderAll();
});
renderCards(); renderTabs(); renderAll(); renderTrace(); renderSummary();
</script>
</body>
</html>
"""

if __name__ == "__main__":
    main()
