// Deterministic settlement verdict engine.
//
// MoneyLock separates probabilistic AI extraction from money arithmetic: an LLM may
// read an invoice, but it never computes a verdict or an amount. This module is the
// fixed formula. It is pure, has no DOM and no network, and returns the same output
// for the same lot every time, so a browser, a partner site and a third party can each
// re-run it and compare results.
//
// Verdict precedence: CONFLICT > HOLD > REVIEW > PASS.

import { RULES } from "./lots.js";

const REASONS = {
  EVIDENCE_MISSING: {
    verdict: "CONFLICT",
    text: "A required document is missing, so the receivable cannot be confirmed.",
  },
  EVIDENCE_MISMATCH: {
    verdict: "CONFLICT",
    text: "Two documents disagree on quantity or value, so the figures cannot be reconciled.",
  },
  AMOUNT_MISMATCH: {
    verdict: "CONFLICT",
    text: "Invoiced amount does not equal quantity times the settled unit price.",
  },
  LEDGER_GAP: {
    verdict: "CONFLICT",
    text: "Deposit plus deductions, offsets and open amounts do not add up to the invoiced amount.",
  },
  PRICE_SPIKE: {
    verdict: "HOLD",
    text: "Settled unit price is at or above the price-spike threshold against the contract price.",
  },
  OPEN_DISPUTE: {
    verdict: "HOLD",
    text: "An open return or quality dispute is recorded against this lot.",
  },
  VOLUME_ANOMALY: {
    verdict: "REVIEW",
    text: "Shipped volume is at or above the anomaly threshold against this lot's own history.",
  },
  ALL_RECONCILED: {
    verdict: "PASS",
    text: "Every document agrees and the ledger closes to the deposit received.",
  },
};

const round2 = (value) => Math.round(value * 100) / 100;

const won = (value) => Number(value).toLocaleString("en-US");

export class Verdict {
  /**
   * Assess one lot.
   *
   * :param lot: A lot from the batch, with quantities, prices, ledger figures and evidence.
   * :return: The verdict, its reason codes, the amounts behind it and the advance figures.
   */
  static assess(lot) {
    const invoiced = Math.round(lot.quantityKg * lot.unitActual);
    const contractValue = Math.round(lot.quantityKg * lot.unitContract);
    const priceRatio = round2(lot.unitActual / lot.unitContract);
    const volumeRatio = round2(lot.quantityKg / lot.priorAvgVolumeKg);

    // What the deposit should be once every agreed deduction, offset and open amount is applied.
    const expectedDeposit = invoiced - lot.deduction - lot.offset - lot.dispute - lot.unsettled;
    const ledgerGap = Math.round(lot.paid - expectedDeposit);

    const codes = [];
    const missing = lot.evidence.filter((item) => item.state === "missing");
    const mismatch = lot.evidence.filter((item) => item.state === "mismatch");
    if (missing.length) codes.push("EVIDENCE_MISSING");
    if (mismatch.length) codes.push("EVIDENCE_MISMATCH");
    if (invoiced !== Math.round(lot.quantityKg * lot.unitActual)) codes.push("AMOUNT_MISMATCH");
    if (ledgerGap !== 0) codes.push("LEDGER_GAP");
    if (priceRatio >= RULES.priceSpikeRatio) codes.push("PRICE_SPIKE");
    if (lot.dispute > 0) codes.push("OPEN_DISPUTE");
    if (volumeRatio >= RULES.volumeAnomalyRatio) codes.push("VOLUME_ANOMALY");
    if (codes.length === 0) codes.push("ALL_RECONCILED");

    const verdict = codes.reduce((worst, code) => {
      const order = { CONFLICT: 3, HOLD: 2, REVIEW: 1, PASS: 0 };
      const candidate = REASONS[code].verdict;
      return order[candidate] > order[worst] ? candidate : worst;
    }, "PASS");

    const collected = lot.paid;
    const advanceRate = verdict === "PASS" ? RULES.advanceRatePass : null;
    const advanceAmount = advanceRate === null ? 0 : Math.round(collected * advanceRate);

    return {
      lotId: lot.id,
      verdict,
      reasonCodes: codes,
      reasons: codes.map((code) => ({ code, text: REASONS[code].text })),
      ruleVersion: RULES.version,
      amounts: {
        currency: "KRW",
        contractValue,
        invoiced,
        deduction: lot.deduction,
        dispute: lot.dispute,
        offset: lot.offset,
        collected,
        unsettled: lot.unsettled,
        expectedDeposit,
        ledgerGap,
        exposure: lot.unsettled + lot.dispute,
      },
      ratios: { price: priceRatio, volume: volumeRatio },
      advance: {
        eligible: verdict === "PASS",
        rate: advanceRate,
        amount: advanceAmount,
      },
      checks: [
        { name: "Contract value", value: `${won(contractValue)} KRW` },
        { name: "Invoiced", value: `${won(invoiced)} KRW` },
        { name: "Expected deposit", value: `${won(expectedDeposit)} KRW` },
        { name: "Deposit received", value: `${won(lot.paid)} KRW` },
        { name: "Ledger gap", value: `${won(ledgerGap)} KRW` },
        { name: "Price ratio", value: `${priceRatio.toFixed(2)}x (limit ${RULES.priceSpikeRatio.toFixed(2)}x)` },
        { name: "Volume ratio", value: `${volumeRatio.toFixed(2)}x (limit ${RULES.volumeAnomalyRatio.toFixed(1)}x)` },
      ],
    };
  }

  /**
   * Assess every lot in a batch and total the result.
   *
   * :param batch: The batch object from lots.js.
   * :return: One entry per lot plus batch totals.
   */
  static batch(batch) {
    const lots = batch.lots.map((lot) => ({ lot, verdict: Verdict.assess(lot) }));
    const sum = (pick) => lots.reduce((total, entry) => total + pick(entry), 0);
    const byVerdict = { PASS: 0, REVIEW: 0, HOLD: 0, CONFLICT: 0 };
    for (const entry of lots) byVerdict[entry.verdict.verdict] += 1;
    const invoiced = sum((entry) => entry.verdict.amounts.invoiced);
    const collected = sum((entry) => entry.verdict.amounts.collected);
    const passInvoiced = sum((entry) => (entry.verdict.verdict === "PASS" ? entry.verdict.amounts.invoiced : 0));
    return {
      batchId: batch.id,
      asOf: batch.asOf,
      ruleVersion: RULES.version,
      totals: {
        currency: "KRW",
        lots: lots.length,
        byVerdict,
        invoiced,
        collected,
        passInvoiced,
        heldInvoiced: invoiced - passInvoiced,
        heldShare: round2((invoiced - passInvoiced) / invoiced),
        advanceAmount: sum((entry) => entry.verdict.advance.amount),
      },
      lots,
    };
  }
}
