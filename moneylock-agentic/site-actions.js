// Registers the MoneyLock Attestation Site's operations with the agent runtime.
//
// agent-manifest.json loads this module through "actions.module". Only the names listed in
// "actions.agentTools" become model tools, offered to the model as website_<name>.
//
// Each action wraps a method on App.page, the page object js/page.js exports, so the
// assistant and the page's own buttons run the same code. The runtime checks arguments
// against inputSchema before execute() runs, and asks the visitor to confirm an
// "irreversible" action before it runs.

import { App, ensurePage } from "./js/page.js";

const page = () => ensurePage();

const LOT_IDS = App.BATCH.lots.map((lot) => lot.id);

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.computeVerdictAction());
    actions.register(SiteActions.anchorAction());
    actions.register(SiteActions.verifyAction());
  }

  /* ── read: the batch, the lots and the page's state ─────────────────── */

  static readStateAction() {
    return {
      name: "get_lot_state",
      description:
        "Read the synthetic settlement batch: every lot with its id, item, buyer, shipped date, quantity, invoice number, evidence set with each document's state, the deterministic verdict with reason codes and amounts, the batch totals, the published rule constants, the devnet status, the browser's signer, the latest attestation and the data version. Call it before answering about any lot, amount or verdict, and again in the turn that anchors or verifies: those calls need the current version.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => page().getState(),
    };
  }

  /* ── read: one verdict, recomputed ─────────────────────────────────── */

  static computeVerdictAction() {
    return {
      name: "compute_verdict",
      description:
        "Recompute the deterministic verdict for one lot with the published fixed formula and return the four-state verdict (PASS, REVIEW, HOLD, CONFLICT), its reason codes, the checks behind it and the advance figures. It is pure computation: it changes nothing and is safe to call repeatedly. It also selects that lot on the page.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["lotId"],
        properties: {
          lotId: { type: "string", enum: LOT_IDS, description: "Lot id from website_get_lot_state." },
        },
      },
      execute: (args) => page().computeVerdict(args),
    };
  }

  /* ── irreversible: write the attestation to Solana devnet ──────────── */

  static anchorAction() {
    return {
      name: "anchor_attestation",
      description:
        "Write one lot's attestation to Solana devnet as a Memo transaction. The page builds the canonical JSON, hashes it with SHA-256 in the browser and sends MONEYLOCK/v1|KIND=LOT|ID=…|STATUS=…|AMT=…|SHA256=… signed by the browser's devnet signer. This costs no real money but cannot be undone once confirmed, so the browser asks the visitor before it runs; the visitor's wallet may also ask them to sign. In the turn you call it, first call website_get_lot_state and pass its version as expectedVersion. Returns the signature, slot and explorer link, or ok false with a reason when the visitor declines, no signer is available, or devnet refuses.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["lotId", "expectedVersion"],
        properties: {
          lotId: { type: "string", enum: LOT_IDS, description: "Lot id from website_get_lot_state." },
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "The page's current version, read in this turn from website_get_lot_state. A stale value is refused and changes nothing.",
          },
        },
      },
      execute: (args) => page().anchor(args),
    };
  }

  /* ── read: re-read the chain and compare ───────────────────────────── */

  static verifyAction() {
    return {
      name: "verify_attestation",
      description:
        "Re-read a MoneyLock Memo from Solana devnet and compare its SHA-256 with the hash the current batch data produces. Use the signature from a previous anchoring, or leave it out to check the latest attestation in this browser. Returns match true or false, both hashes, the on-chain status code, the slot, the block time and the explorer link. Reads only.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          signature: { type: "string", maxLength: 128, description: "Devnet transaction signature. Leave it out to use the latest attestation." },
          lotId: { type: "string", enum: LOT_IDS, description: "Only used with a signature that omits the lot id." },
        },
      },
      execute: (args) => page().verify(args),
    };
  }
}

export const registerActions = SiteActions.registerActions;
