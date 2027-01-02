// The reads this site shares with other agent sites, through its action bridge.
//
// bridge/agent-manifest.json names this file. When another agent site calls this network,
// the bridge loads it in a hidden frame on this site's origin, which has no page. Only the
// three reads below are shared: a partner can read the batch, recompute a verdict and
// re-check a devnet attestation, but it can never anchor anything. Anchoring stays on this
// site's own page, where the visitor confirms it and signs.
//
// Nothing here touches the page, localStorage or a wallet. The devnet read uses the public
// JSON-RPC endpoint directly, so the frame needs no Solana library.

import { BATCH, RULES } from "../js/lots.js";
import { Verdict } from "../js/verdict.js";
import { attestationDocument, canonicalJson, memoText, parseMemo, sha256Hex } from "../js/canonical.js";

const RPC_ENDPOINT = "https://api.devnet.solana.com";
const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const EXPLORER = "https://explorer.solana.com";

const LOT_IDS = BATCH.lots.map((lot) => lot.id);

class BridgeActions {
  /** Sites allowed to call these reads. */
  static CALLERS = ["https://dreamersdreaming.github.io"];

  static registerActions(actions) {
    actions.register(BridgeActions.readStateAction());
    actions.register(BridgeActions.computeVerdictAction());
    actions.register(BridgeActions.verifyAction());
  }

  static readStateAction() {
    return {
      name: "get_lot_state",
      description:
        "Read the synthetic settlement batch this site publishes: every lot with its evidence set, its deterministic verdict, the amounts and the rule constants, plus the batch totals. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: BridgeActions.readState,
    };
  }

  static readState() {
    const summary = Verdict.batch(BATCH);
    return {
      site: {
        name: "MoneyLock Attestation Site",
        operator: "NiceFarm (좋은농장)",
        network: "moneylock_attestation",
        manifest: "https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-agentic/agent-manifest.json",
      },
      batch: {
        id: BATCH.id,
        asOf: BATCH.asOf,
        currency: BATCH.currency,
        seller: BATCH.seller,
        buyers: BATCH.buyers,
        note: BATCH.note,
        totals: summary.totals,
      },
      lots: summary.lots.map(({ lot, verdict }) => ({
        id: lot.id,
        item: lot.item,
        buyer: lot.buyer,
        shipped: lot.shipped,
        quantityKg: lot.quantityKg,
        verdict: verdict.verdict,
        reasonCodes: verdict.reasonCodes,
        amounts: verdict.amounts,
        advance: verdict.advance,
        evidence: lot.evidence.map((item) => ({ doc: item.doc, state: item.state })),
      })),
      rules: RULES,
      note: "Synthetic demonstration data. Shared cross-site as a read only; no anchor is available to a calling site.",
    };
  }

  static computeVerdictAction() {
    return {
      name: "compute_verdict",
      description:
        "Recompute one lot's deterministic verdict with the published fixed formula and return the four-state verdict, reason codes, checks and advance figures. Pure computation; changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["lotId"],
        properties: {
          lotId: { type: "string", enum: LOT_IDS, description: "Lot id from get_lot_state." },
        },
      },
      execute: BridgeActions.computeVerdict,
    };
  }

  static computeVerdict(args) {
    const lot = BATCH.lots.find((entry) => entry.id === args.lotId);
    if (!lot) return { ok: false, reason: `No lot "${args.lotId}" in this batch.`, lots: LOT_IDS };
    return { ok: true, lotId: lot.id, item: lot.item, verdict: Verdict.assess(lot), evidence: lot.evidence };
  }

  static verifyAction() {
    return {
      name: "verify_attestation",
      description:
        "Re-read a MoneyLock Memo from Solana devnet and compare its SHA-256 with the hash the published batch data produces now. Returns match true or false, both hashes, the on-chain status, the slot and the explorer link. Reads only.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["signature"],
        properties: {
          signature: { type: "string", maxLength: 128, description: "Devnet transaction signature." },
        },
      },
      execute: BridgeActions.verify,
    };
  }

  static async verify({ signature }) {
    const tx = await BridgeActions.rpc("getParsedTransaction", [
      signature,
      { commitment: "confirmed", maxSupportedTransactionVersion: 0 },
    ]);
    if (!tx) return { ok: false, reason: "No confirmed devnet transaction with that signature was found." };
    const instructions = (tx.transaction.message.instructions || []).concat(
      ((tx.meta || {}).innerInstructions || []).reduce((all, inner) => all.concat(inner.instructions || []), []),
    );
    let memo = null;
    for (const instruction of instructions) {
      if (instruction.program === "spl-memo" || instruction.programId === MEMO_PROGRAM_ID) {
        memo = instruction.parsed || memo;
      }
    }
    if (!memo) return { ok: false, reason: "That transaction carries no Memo instruction." };
    const fields = parseMemo(String(memo));
    if (!fields) return { ok: false, reason: "That transaction is not a MoneyLock memo.", memo };
    const lot = BATCH.lots.find((entry) => entry.id === fields.ID);
    if (!lot) return { ok: false, reason: `The memo names lot "${fields.ID}", which is not in this batch.`, memo };
    const verdict = Verdict.assess(lot);
    const canonical = canonicalJson(attestationDocument(BATCH, lot, verdict));
    const currentHash = await sha256Hex(canonical);
    const match = (fields.SHA256 || "").toLowerCase() === currentHash;
    return {
      ok: true,
      lotId: lot.id,
      match,
      onChainHash: fields.SHA256 || null,
      currentHash,
      onChainStatus: fields.STATUS || null,
      currentStatus: verdict.verdict,
      expectedMemo: memoText(verdict, currentHash),
      slot: tx.slot,
      blockTime: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null,
      explorer: `${EXPLORER}/tx/${signature}?cluster=devnet`,
    };
  }

  static async rpc(method, params) {
    const response = await fetch(RPC_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!response.ok) throw new Error(`Devnet RPC answered ${response.status}.`);
    const body = await response.json();
    if (body.error) throw new Error(body.error.message || "Devnet RPC error.");
    return body.result;
  }
}

export const registerActions = BridgeActions.registerActions;
