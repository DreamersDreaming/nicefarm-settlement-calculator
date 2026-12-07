// Canonical JSON, SHA-256 and the Solana Memo text used for on-chain attestation.
//
// The hash covers a canonical (sorted-key, no-whitespace) JSON document of the lot's
// verdict and amounts. Anyone holding the batch data can rebuild the same document and
// recompute the hash, so the on-chain record is verifiable without trusting this site.

export const MEMO_SCHEMA = "MONEYLOCK/v1";

/**
 * Serialise a value with object keys sorted at every level and no whitespace.
 *
 * :param value: Any JSON-compatible value.
 * :return: The canonical JSON string.
 */
export function canonicalJson(value) {
  const walk = (node) => {
    if (Array.isArray(node)) return `[${node.map(walk).join(",")}]`;
    if (node && typeof node === "object") {
      const keys = Object.keys(node).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${walk(node[key])}`).join(",")}}`;
    }
    return JSON.stringify(node);
  };
  return walk(value);
}

/**
 * Hash a UTF-8 string with SHA-256 through the Web Crypto API.
 *
 * :param text: The text to hash.
 * :return: A promise of the 64-character lowercase hex digest.
 */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Build the document that is hashed and summarised on-chain.
 *
 * :param batch: The batch the lot belongs to.
 * :param lot: The lot itself.
 * :param verdict: The verdict returned by Verdict.assess().
 * :return: The attestation document.
 */
export function attestationDocument(batch, lot, verdict) {
  return {
    schema: "moneylock/attestation/v1",
    network: "moneylock_attestation",
    batchId: batch.id,
    asOf: batch.asOf,
    lot: {
      id: lot.id,
      item: lot.item,
      spec: lot.spec,
      buyer: lot.buyer,
      shipped: lot.shipped,
      quantityKg: lot.quantityKg,
      unitContract: lot.unitContract,
      unitActual: lot.unitActual,
      invoiceNo: lot.invoiceNo,
    },
    verdict: {
      status: verdict.verdict,
      reasonCodes: verdict.reasonCodes,
      ruleVersion: verdict.ruleVersion,
    },
    amounts: {
      currency: verdict.amounts.currency,
      invoiced: verdict.amounts.invoiced,
      deduction: verdict.amounts.deduction,
      dispute: verdict.amounts.dispute,
      offset: verdict.amounts.offset,
      collected: verdict.amounts.collected,
      unsettled: verdict.amounts.unsettled,
    },
    evidence: lot.evidence.map((item) => ({ doc: item.doc, state: item.state })),
  };
}

/**
 * Compose the Solana Memo string for an attestation.
 *
 * :param verdict: The verdict returned by Verdict.assess().
 * :param hash: The SHA-256 hex digest of the canonical document.
 * :return: The memo text, at most 566 bytes, which fits in one Memo instruction.
 */
export function memoText(verdict, hash) {
  return `${MEMO_SCHEMA}|KIND=LOT|ID=${verdict.lotId}|STATUS=${verdict.verdict}|AMT=${verdict.amounts.collected}|SHA256=${hash}`;
}

/**
 * Read the fields back out of a memo string.
 *
 * :param memo: The memo text read from the chain.
 * :return: The parsed fields, or null when the text is not a MoneyLock memo.
 */
export function parseMemo(memo) {
  if (typeof memo !== "string" || !memo.startsWith(`${MEMO_SCHEMA}|`)) return null;
  const fields = {};
  for (const part of memo.split("|").slice(1)) {
    const index = part.indexOf("=");
    if (index > 0) fields[part.slice(0, index)] = part.slice(index + 1);
  }
  return fields;
}
