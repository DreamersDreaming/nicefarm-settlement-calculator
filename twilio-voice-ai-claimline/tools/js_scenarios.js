#!/usr/bin/env bun
/*
 * Runs the shared golden scenarios (fixtures/scenarios.json) against the JavaScript
 * engine in engine.js, using the same expectations the Python test-suite checks.
 *
 *   bun tools/js_scenarios.js                    # verify + print summary
 *   bun tools/js_scenarios.js --json out.json    # verify + dump transcripts (for parity)
 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const engine = require(path.join(root, 'engine.js'));

const dataset = JSON.parse(fs.readFileSync(path.join(root, 'data', 'orders.json'), 'utf8'));
const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'scenarios.json'), 'utf8'));

function subsetMatch(actual, expected) {
  if (expected === null) return actual === null || actual === undefined;
  if (typeof expected !== 'object') return actual === expected;
  for (const k of Object.keys(expected)) {
    if (k === 'created_at') continue;
    if (JSON.stringify(actual ? actual[k] : undefined) !== JSON.stringify(expected[k])) return false;
  }
  return true;
}

function checkScenario(sc, result) {
  const errs = [];
  const ex = sc.expect;
  if (result.final_state !== ex.final_state) errs.push(`final_state ${result.final_state} != ${ex.final_state}`);
  if (result.outcome !== ex.outcome) errs.push(`outcome ${result.outcome} != ${ex.outcome}`);
  if (ex.ticket === null) {
    if (result.ticket !== null) errs.push('expected no ticket, got ' + JSON.stringify(result.ticket));
  } else if (!subsetMatch(result.ticket, ex.ticket)) {
    errs.push('ticket mismatch: ' + JSON.stringify(result.ticket));
  }
  const states = result.turns.map((t) => t.state);
  const intents = result.turns.map((t) => t.intent);
  if (JSON.stringify(states) !== JSON.stringify(ex.turn_states)) errs.push(`turn_states ${JSON.stringify(states)} != ${JSON.stringify(ex.turn_states)}`);
  if (JSON.stringify(intents) !== JSON.stringify(ex.turn_intents)) errs.push(`turn_intents ${JSON.stringify(intents)} != ${JSON.stringify(ex.turn_intents)}`);
  ex.must_say.forEach((phrases, i) => {
    const reply = (result.turns[i] ? result.turns[i].reply : '').toLowerCase();
    phrases.forEach((p) => {
      if (!reply.includes(p.toLowerCase())) errs.push(`turn ${i + 1} missing "${p}" in: ${result.turns[i] ? result.turns[i].reply : '(none)'}`);
    });
  });
  return errs;
}

const jsonFlag = process.argv.indexOf('--json');
let pass = 0;
const out = { engine: 'js', scenarios: [] };
for (const sc of fixtures.scenarios) {
  const res = engine.runScenario(dataset, sc);
  const errs = checkScenario(sc, res);
  out.scenarios.push({ id: sc.id, turns: res.turns, final_state: res.final_state, outcome: res.outcome, ticket: res.ticket });
  if (errs.length === 0) {
    pass++;
    console.log(`PASS  ${sc.id}`);
  } else {
    console.log(`FAIL  ${sc.id}`);
    for (const e of errs) console.log('      - ' + e);
  }
}
console.log(`\nJS engine: ${pass}/${fixtures.scenarios.length} scenarios passed`);
if (jsonFlag !== -1 && process.argv[jsonFlag + 1]) {
  fs.writeFileSync(process.argv[jsonFlag + 1], JSON.stringify(out, null, 2));
  console.log('transcripts written to ' + process.argv[jsonFlag + 1]);
}
process.exit(pass === fixtures.scenarios.length ? 0 : 1);
