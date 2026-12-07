// The MoneyLock attestation console: page state, rendering, and the operations the
// agent actions call.
//
// The page and the assistant share this one object (App.page). A button on the page and
// a tool call from an agent reach the same methods, so the same rules apply either way:
// a verdict is always computed by verdict.js, a hash always by canonical.js, and an
// on-chain write always needs a signature.

import { BATCH, RULES } from "./lots.js";
import { Verdict } from "./verdict.js";
import { attestationDocument, canonicalJson, memoText, parseMemo, sha256Hex } from "./canonical.js";
import { Chain, RPC_ENDPOINT } from "./chain.js";

const HISTORY_KEY = "moneylock_agentic_attestations_v1";

const won = (value) => Number(value).toLocaleString("en-US");
const el = (id) => document.getElementById(id);
const esc = (value) => String(value).replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[character]));

const VERDICT_CLASS = { PASS: "pass", REVIEW: "review", HOLD: "hold", CONFLICT: "conflict" };

export const App = {
  BATCH,
  RULES,
  page: null,
};

class Page {
  constructor() {
    this.selectedLotId = BATCH.lots[0].id;
    this.version = 0;
    this.summary = Verdict.batch(BATCH);
    this.hash = null;
    this.memo = null;
    this.attestation = null;
    this.verification = null;
    this.error = null;
    this.busy = false;
    this.chain = { ok: false, detail: "Checking devnet…" };
    this.wallet = { address: null, balanceSol: null, mode: "demo", browser: null };
    this.history = this.loadHistory();
  }

  /* ── state ─────────────────────────────────────────────────────────────── */

  lot(id = this.selectedLotId) {
    return BATCH.lots.find((entry) => entry.id === id) || null;
  }

  entry(id = this.selectedLotId) {
    return this.summary.lots.find((item) => item.lot.id === id) || null;
  }

  version_() {
    return this.version;
  }

  bump() {
    this.version += 1;
  }

  /**
   * Everything the assistant may state as fact, as plain JSON.
   */
  getState() {
    const entry = this.entry();
    return {
      site: {
        name: "MoneyLock Attestation Site",
        operator: "NiceFarm (좋은농장)",
        network: "moneylock_attestation",
        frontAgent: "attestation_agent",
        page: "https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-agentic/",
        manifest: "https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-agentic/agent-manifest.json",
        networkDefinition: "https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-agentic/moneylock.network.json",
        machineReadableBatch: "https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-agentic/api/lots.json",
      },
      batch: {
        id: BATCH.id,
        asOf: BATCH.asOf,
        cycle: BATCH.cycle,
        seller: BATCH.seller,
        buyers: BATCH.buyers,
        note: BATCH.note,
        totals: this.summary.totals,
      },
      lots: this.summary.lots.map((item) => ({
        id: item.lot.id,
        item: item.lot.item,
        spec: item.lot.spec,
        buyer: item.lot.buyer,
        shipped: item.lot.shipped,
        quantityKg: item.lot.quantityKg,
        verdict: item.verdict.verdict,
        reasonCodes: item.verdict.reasonCodes,
        amounts: item.verdict.amounts,
        advance: item.verdict.advance,
        evidence: item.lot.evidence.map((evidence) => ({ doc: evidence.doc, state: evidence.state })),
        attested: this.attestation?.lotId === item.lot.id ? this.attestation : null,
      })),
      selectedLot: entry ? this.lotState(entry) : null,
      rules: RULES,
      chain: {
        cluster: "devnet",
        rpc: RPC_ENDPOINT,
        status: this.chain,
        wallet: this.wallet,
        memoProgram: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
        memoFormat: "MONEYLOCK/v1|KIND=LOT|ID=<lot>|STATUS=<verdict>|AMT=<collected KRW>|SHA256=<64 hex>",
      },
      attestation: this.attestation,
      verification: this.verification,
      history: this.history.slice(0, 5),
      capabilities: [
        { action: "get_lot_state", effect: "read" },
        { action: "compute_verdict", effect: "read" },
        { action: "anchor_attestation", effect: "irreversible", requires: "visitor confirmation and a devnet signature" },
        { action: "verify_attestation", effect: "read" },
      ],
      limits: [
        "The batch is synthetic. Nothing here is a real receivable, a loan approval or an offer of credit.",
        "MoneyLock records, reconciles, reports and anchors. Partner institutions make lending decisions.",
        "This site cannot move money, release an escrow, change a settlement figure or delete an attestation.",
        "An attestation proves only that a given hash was written by a given devnet key at a given slot. It is not an identity check.",
      ],
    };
  }

  lotState(entry) {
    return {
      id: entry.lot.id,
      item: entry.lot.item,
      spec: entry.lot.spec,
      buyer: entry.lot.buyer,
      shipped: entry.lot.shipped,
      quantityKg: entry.lot.quantityKg,
      unitContract: entry.lot.unitContract,
      unitActual: entry.lot.unitActual,
      invoiceNo: entry.lot.invoiceNo,
      verdict: entry.verdict,
      notes: {
        deduction: entry.lot.deductionNote,
        offset: entry.lot.offsetNote,
      },
      evidence: entry.lot.evidence,
      attested: this.attestation?.lotId === entry.lot.id ? this.attestation : null,
    };
  }

  /* ── operations the agent actions call ────────────────────────────────── */

  computeVerdict({ lotId } = {}) {
    const id = lotId || this.selectedLotId;
    const entry = this.entry(id);
    if (!entry) {
      return { ok: false, reason: `No lot "${id}" in this batch.`, lots: BATCH.lots.map((lot) => lot.id) };
    }
    if (id !== this.selectedLotId) {
      this.selectedLotId = id;
      this.hash = null;
      this.memo = null;
      this.verification = null;
      this.bump();
      this.render();
    }
    return { ok: true, ...this.lotState(entry) };
  }

  /**
   * Read-only pre-check for an attestation, used by the confirmation dialog and by the
   * page's own button so both show the same thing.
   */
  async checkAnchor({ lotId } = {}) {
    const entry = this.entry(lotId || this.selectedLotId);
    if (!entry) return { ok: false, reason: `No lot "${lotId}" in this batch.` };
    const existing = this.attestation?.lotId === entry.lot.id ? this.attestation : null;
    const signer = await this.describeSigner();
    if (!existing && !signer.ready) {
      return { ok: false, reason: signer.reason };
    }
    const document = attestationDocument(BATCH, entry.lot, entry.verdict);
    const hash = await sha256Hex(canonicalJson(document));
    return {
      ok: true,
      lotId: entry.lot.id,
      item: entry.lot.item,
      verdict: entry.verdict.verdict,
      amountKrw: entry.verdict.amounts.collected,
      sha256: hash,
      memo: memoText(entry.verdict, hash),
      alreadyAttested: existing ? existing.signature : null,
      signer: signer.label,
      cluster: "devnet",
    };
  }

  async describeSigner() {
    if (this.wallet.mode === "wallet" && Chain.browserWallet()) {
      return { ready: true, label: "your browser wallet (devnet), signed in the extension" };
    }
    if (!Chain.available()) {
      return { ready: false, reason: "The Solana library did not load in this browser, so nothing can be anchored." };
    }
    if (this.wallet.address) {
      return { ready: true, label: `the demo devnet wallet in this browser (${this.wallet.address.slice(0, 4)}…${this.wallet.address.slice(-4)})` };
    }
    return { ready: true, label: "a throwaway devnet wallet this page creates for this browser, funded with 1 SOL from faucet.solana.com in one manual step" };
  }

  async anchor({ lotId, expectedVersion } = {}) {
    const entry = this.entry(lotId || this.selectedLotId);
    if (!entry) return { ok: false, reason: `No lot "${lotId}" in this batch.` };
    if (!Number.isInteger(expectedVersion)) {
      return { ok: false, reason: "expectedVersion is required: read website_get_lot_state in this turn and pass its version." };
    }
    if (expectedVersion !== this.version) {
      return { ok: false, reason: `The page changed since version ${expectedVersion}. Read the state again before anchoring.` };
    }
    if (!Chain.available()) return { ok: false, reason: "The Solana library did not load, so nothing can be anchored." };

    this.busy = true;
    this.render();
    try {
      if (this.wallet.mode === "demo" && !this.wallet.address) {
        const wallet = await Chain.ensureDemoWallet();
        this.wallet.address = wallet.address;
        this.wallet.balanceSol = wallet.balanceSol;
      }
      const document = attestationDocument(BATCH, entry.lot, entry.verdict);
      const hash = await sha256Hex(canonicalJson(document));
      const memo = memoText(entry.verdict, hash);
      const sent = await Chain.sendMemo(memo, this.wallet.mode);
      this.hash = hash;
      this.memo = memo;
      this.attestation = {
        lotId: entry.lot.id,
        item: entry.lot.item,
        verdict: entry.verdict.verdict,
        amountKrw: entry.verdict.amounts.collected,
        sha256: hash,
        memo,
        signature: sent.signature,
        slot: sent.slot,
        signer: sent.signer,
        wallet: sent.wallet,
        cluster: "devnet",
        explorer: Chain.explorerTx(sent.signature),
        at: new Date().toISOString(),
      };
      this.verification = null;
      this.addHistory(this.attestation);
      this.bump();
      await this.refreshWallet();
      return { ok: true, ...this.attestation };
    } catch (error) {
      this.error = error?.message || String(error);
      const needsSol = /no devnet SOL|fee|insufficient|3005|Attempt to debit/i.test(this.error);
      return {
        ok: false,
        reason: needsSol
          ? `The devnet write did not complete: the signer has no devnet SOL for the fee. The RPC faucet is closed on devnet, so copy the wallet address from the signer box and request 1 SOL at https://faucet.solana.com (one captcha), then anchor again.`
          : `The devnet write did not complete: ${this.error}`,
      };
    } finally {
      this.busy = false;
      this.render();
    }
  }

  async verify({ signature, lotId } = {}) {
    const target = signature || this.attestation?.signature || this.history[0]?.signature;
    if (!target) {
      return { ok: false, reason: "No attestation to verify yet. Anchor a lot first, or pass a devnet signature." };
    }
    if (!Chain.available()) return { ok: false, reason: "The Solana library did not load, so devnet cannot be read." };
    try {
      const onChain = await Chain.readMemo(target);
      const fields = parseMemo(onChain.memo);
      if (!fields) return { ok: false, reason: "That transaction is not a MoneyLock memo.", onChain };
      const entry = this.entry(fields.ID || lotId);
      if (!entry) return { ok: false, reason: `The memo names lot "${fields.ID}", which is not in this batch.`, onChain };
      const document = attestationDocument(BATCH, entry.lot, entry.verdict);
      const localHash = await sha256Hex(canonicalJson(document));
      const match = (fields.SHA256 || "").toLowerCase() === localHash;
      this.verification = {
        signature: target,
        lotId: entry.lot.id,
        match,
        onChainHash: fields.SHA256 || null,
        currentHash: localHash,
        onChainStatus: fields.STATUS || null,
        currentStatus: entry.verdict.verdict,
        slot: onChain.slot,
        blockTime: onChain.blockTime,
        explorer: onChain.explorer,
        checkedAt: new Date().toISOString(),
      };
      this.bump();
      this.render();
      return { ok: true, ...this.verification };
    } catch (error) {
      return { ok: false, reason: error?.message || String(error) };
    }
  }

  /* ── rendering ─────────────────────────────────────────────────────────── */

  async boot() {
    this.render();
    Chain.status().then((status) => {
      this.chain = status;
      this.renderNet();
    });
    const stored = Chain.available() ? Chain.loadDemoWallet() : null;
    if (stored) {
      this.wallet.address = stored.address;
      await this.refreshWallet().catch(() => {});
    }
    this.wallet.browser = Chain.available() ? Chain.browserWallet()?.name || null : null;
    this.renderWallet();
    await this.refreshHash();
    this.bind();
  }

  bind() {
    document.querySelectorAll("[data-lot]").forEach((button) => {
      button.addEventListener("click", () => {
        this.selectedLotId = button.dataset.lot;
        this.hash = null;
        this.memo = null;
        this.verification = null;
        this.bump();
        this.render();
      });
    });
    el("btnDemoWallet")?.addEventListener("click", async () => {
      this.wallet.mode = "demo";
      el("walletNote").textContent = "Creating a throwaway devnet wallet and asking the faucet for 1 SOL…";
      try {
        const wallet = await Chain.ensureDemoWallet();
        this.wallet.address = wallet.address;
        this.wallet.balanceSol = wallet.balanceSol;
        el("walletNote").textContent = wallet.airdrop?.error
          ? `Wallet ${wallet.address} created. The faucet refused: ${wallet.airdrop.error}. Try again later, or connect your own wallet.`
          : `Wallet ${wallet.address} ready with ${wallet.balanceSol.toFixed(3)} devnet SOL.`;
        this.bump();
      } catch (error) {
        el("walletNote").textContent = `Could not create a wallet: ${error.message || error}`;
      }
      this.renderWallet();
    });
    el("btnBrowserWallet")?.addEventListener("click", async () => {
      const wallet = Chain.browserWallet();
      if (!wallet) {
        el("walletNote").textContent = "No browser wallet found. Install Phantom or Solflare, switch it to Devnet, then reload.";
        return;
      }
      try {
        const response = await wallet.provider.connect();
        const address = (response?.publicKey || wallet.provider.publicKey)?.toString();
        this.wallet.mode = "wallet";
        this.wallet.address = address || null;
        el("walletNote").textContent = `${wallet.name} connected on devnet as ${address}. Signatures happen in the extension.`;
        await this.refreshWallet();
        this.bump();
      } catch (error) {
        el("walletNote").textContent = `${wallet.name} was not connected: ${error.message || error}`;
      }
    });
    el("btnAnchor")?.addEventListener("click", async () => {
      if (this.busy) return;
      const lotId = this.selectedLotId;
      const check = await this.checkAnchor({ lotId });
      if (!check.ok) {
        el("attestResult").className = "result is-bad";
        el("attestResult").textContent = check.reason;
        el("attestResult").hidden = false;
        return;
      }
      const ok = window.confirm(`Anchor lot ${check.lotId} (${check.verdict}, ${won(check.amountKrw)} KRW) to devnet?\n\nThis writes a Memo transaction signed by ${check.signer}. It costs no real money and cannot be deleted once confirmed.`);
      if (!ok) return;
      const result = await this.anchor({ lotId, expectedVersion: this.version });
      const box = el("attestResult");
      box.hidden = false;
      if (result.ok) {
        box.className = "result is-good";
        box.innerHTML = `Anchored on devnet at slot ${esc(result.slot ?? "—")}. Signature <code>${esc(result.signature)}</code> · <a href="${esc(result.explorer)}" target="_blank" rel="noopener">explorer</a>`;
      } else {
        box.className = "result is-bad";
        box.textContent = result.reason;
      }
    });
    el("btnVerify")?.addEventListener("click", async () => {
      const signature = el("verifySig")?.value?.trim() || undefined;
      const result = await this.verify({ signature });
      const box = el("verifyResult");
      box.hidden = false;
      if (result.ok) {
        box.className = `result is-${result.match ? "good" : "bad"}`;
        box.innerHTML = result.match
          ? `On-chain hash matches the current batch data. Lot ${esc(result.lotId)} · slot ${esc(result.slot)} · <a href="${esc(result.explorer)}" target="_blank" rel="noopener">explorer</a>`
          : `Mismatch. On-chain ${esc(result.onChainHash)} · current ${esc(result.currentHash)}. The data changed after the attestation.`;
      } else {
        box.className = "result is-bad";
        box.textContent = result.reason;
      }
    });
  }

  async refreshHash() {
    const entry = this.entry();
    if (!entry) return;
    const document = attestationDocument(BATCH, entry.lot, entry.verdict);
    this.hash = await sha256Hex(canonicalJson(document));
    this.memo = memoText(entry.verdict, this.hash);
    const target = el("hashOut");
    if (target) target.textContent = this.hash;
    const memoOut = el("memoOut");
    if (memoOut) memoOut.textContent = this.memo;
  }

  async refreshWallet() {
    if (!this.wallet.address || !Chain.available()) return;
    try {
      const connection = Chain.connection();
      const lamports = await connection.getBalance(new Chain.web3.PublicKey(this.wallet.address));
      this.wallet.balanceSol = lamports / Chain.web3.LAMPORTS_PER_SOL;
    } catch {
      this.wallet.balanceSol = null;
    }
    this.renderWallet();
  }

  loadHistory() {
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  }

  addHistory(entry) {
    this.history = [entry, ...this.history.filter((item) => item.signature !== entry.signature)].slice(0, 8);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(this.history));
    } catch {
      /* storage may be off; the page still works */
    }
  }

  render() {
    this.renderTotals();
    this.renderBatch();
    this.renderLot();
    this.renderAttestation();
    this.renderHistory();
    this.renderNet();
    this.renderWallet();
  }

  renderNotAvailable() {
    // Keeps the page honest if the Solana library is missing.
    this.chain = { ok: false, detail: "The Solana web3 library did not load. Verdicts and hashes still work; anchoring does not." };
  }

  renderTotals() {
    const totals = this.summary.totals;
    const host = el("totals");
    if (!host) return;
    host.innerHTML = `
      <div class="stat"><span class="stat-label">Batch invoiced</span><strong>${won(totals.invoiced)}</strong><small>KRW · ${totals.lots} lots</small></div>
      <div class="stat stat-pass"><span class="stat-label">PASS lots</span><strong>${won(totals.passInvoiced)}</strong><small>${totals.byVerdict.PASS} of ${totals.lots} lots reconcile</small></div>
      <div class="stat stat-hold"><span class="stat-label">Held</span><strong>${won(totals.heldInvoiced)}</strong><small>${Math.round(totals.heldShare * 100)}% · REVIEW ${totals.byVerdict.REVIEW} · HOLD ${totals.byVerdict.HOLD} · CONFLICT ${totals.byVerdict.CONFLICT}</small></div>
      <div class="stat"><span class="stat-label">Advanceable today</span><strong>${won(totals.advanceAmount)}</strong><small>${Math.round(RULES.advanceRatePass * 100)}% of PASS deposits</small></div>`;
  }

  renderBatch() {
    const body = el("batchBody");
    if (!body) return;
    body.innerHTML = this.summary.lots.map(({ lot, verdict }) => `
      <tr data-lot="${esc(lot.id)}" class="${lot.id === this.selectedLotId ? "is-selected" : ""}">
        <td class="cell-id">${esc(lot.id)}</td>
        <td>${esc(lot.item)}<small>${esc(lot.spec)} · ${esc(lot.buyer)}</small></td>
        <td class="num">${won(verdict.amounts.invoiced)}</td>
        <td class="num">${won(verdict.amounts.collected)}</td>
        <td><span class="badge badge-${VERDICT_CLASS[verdict.verdict]}">${esc(verdict.verdict)}</span></td>
        <td class="cell-why">${verdict.reasonCodes.map((code) => `<code>${esc(code)}</code>`).join(" ")}</td>
      </tr>`).join("");
    body.querySelectorAll("tr[data-lot]").forEach((row) => {
      row.addEventListener("click", () => {
        this.selectedLotId = row.dataset.lot;
        this.hash = null;
        this.memo = null;
        this.verification = null;
        this.bump();
        this.render();
        this.refreshHash();
      });
    });
  }

  renderLot() {
    const host = el("lotDetail");
    const entry = this.entry();
    if (!host || !entry) return;
    const { lot, verdict } = entry;
    const amounts = verdict.amounts;
    host.innerHTML = `
      <div class="lot-head">
        <div>
          <h3>${esc(lot.item)} <span class="muted">${esc(lot.spec)}</span></h3>
          <p class="muted">Lot ${esc(lot.id)} · ${esc(lot.buyer)} · shipped ${esc(lot.shipped)} · invoice ${esc(lot.invoiceNo)}</p>
        </div>
        <span class="badge badge-lg badge-${VERDICT_CLASS[verdict.verdict]}">${esc(verdict.verdict)}</span>
      </div>
      <div class="lot-grid">
        <div>
          <h4>Deterministic checks</h4>
          <table class="mini-table">${verdict.checks.map((check) => `<tr><th>${esc(check.name)}</th><td>${esc(check.value)}</td></tr>`).join("")}</table>
          <h4>Why this verdict</h4>
          <ul class="reason-list">${verdict.reasons.map((reason) => `<li><code>${esc(reason.code)}</code> ${esc(reason.text)}</li>`).join("")}</ul>
        </div>
        <div>
          <h4>Evidence set</h4>
          <ul class="evidence-list">${lot.evidence.map((item) => `
            <li class="ev ev-${esc(item.state)}">
              <span class="ev-dot" aria-hidden="true"></span>
              <div><strong>${esc(item.doc)}</strong><small>${esc(item.source)}</small><p>${esc(item.note)}</p></div>
            </li>`).join("")}</ul>
          <h4>Amounts (KRW)</h4>
          <table class="mini-table">
            <tr><th>Invoiced</th><td>${won(amounts.invoiced)}</td></tr>
            <tr><th>Deduction</th><td>${won(amounts.deduction)}</td></tr>
            <tr><th>Open dispute</th><td>${won(amounts.dispute)}</td></tr>
            <tr><th>Agreed offset</th><td>${won(amounts.offset)}</td></tr>
            <tr><th>Deposit received</th><td>${won(amounts.collected)}</td></tr>
            <tr><th>Unsettled</th><td>${won(amounts.unsettled)}</td></tr>
            <tr class="row-strong"><th>Advance at ${verdict.advance.rate === null ? "—" : `${Math.round(verdict.advance.rate * 100)}%`}</th><td>${won(verdict.advance.amount)}</td></tr>
          </table>
        </div>
      </div>`;
  }

  renderAttestation() {
    const entry = this.entry();
    const host = el("attestMeta");
    if (!host || !entry) return;
    host.innerHTML = `
      <tr><th>Lot</th><td>${esc(entry.lot.id)} · ${esc(entry.verdict.verdict)} · ${won(entry.verdict.amounts.collected)} KRW received</td></tr>
      <tr><th>Rule set</th><td>${esc(RULES.version)} (deterministic, published)</td></tr>
      <tr><th>Signer</th><td>${esc(this.wallet.mode === "wallet" ? `${this.wallet.browser || "Browser"} wallet on devnet` : this.wallet.address ? `Demo devnet wallet ${this.wallet.address}` : "Demo devnet wallet (created when you anchor)")}</td></tr>`;
    const hashOut = el("hashOut");
    if (hashOut && this.hash) hashOut.textContent = this.hash;
    const memoOut = el("memoOut");
    if (memoOut && this.memo) memoOut.textContent = this.memo;
    const last = this.attestation;
    const hist = el("attestLatest");
    if (hist) {
      hist.innerHTML = last
        ? `<h4>Latest attestation</h4><p class="mono">${esc(last.signature)}</p><p class="muted">slot ${esc(last.slot ?? "—")} · signed by ${esc(last.signer)} · <a href="${esc(last.explorer)}" target="_blank" rel="noopener">explorer</a></p>`
        : `<h4>Latest attestation</h4><p class="muted">None in this browser yet. Anchoring writes one Memo transaction to Solana devnet.</p>`;
    }
  }

  renderHistory() {
    const host = el("historyList");
    if (!host) return;
    host.innerHTML = this.history.length
      ? this.history.map((item) => `
        <li>
          <div class="h-top"><strong>${esc(item.lotId)}</strong><span class="badge badge-${VERDICT_CLASS[item.verdict]}">${esc(item.verdict)}</span></div>
          <div class="h-sub mono">${esc(item.signature.slice(0, 12))}…${esc(item.signature.slice(-6))}</div>
          <div class="h-sub muted">slot ${esc(item.slot ?? "—")} · <a href="${esc(item.explorer)}" target="_blank" rel="noopener">explorer</a> · <button type="button" class="link-btn" data-verify="${esc(item.signature)}">verify</button></div>
        </li>`).join("")
      : `<li class="muted">No attestations in this browser yet.</li>`;
    host.querySelectorAll("[data-verify]").forEach((button) => {
      button.addEventListener("click", async () => {
        const result = await this.verify({ signature: button.dataset.verify });
        const box = el("verifyResult");
        box.hidden = false;
        box.className = `result is-${result.ok && result.match ? "good" : "bad"}`;
        box.textContent = result.ok ? (result.match ? "On-chain hash matches current data." : "Mismatch: data changed after attestation.") : result.reason;
      });
    });
  }

  renderNet() {
    const pill = el("netPill");
    const text = el("netText");
    if (!pill || !text) return;
    pill.className = `pill ${this.chain.ok ? "pill-ok" : "pill-off"}`;
    text.textContent = this.chain.ok ? `Devnet ok · slot ${this.chain.slot}` : "Devnet unreachable";
    pill.title = this.chain.endpoint || "";
  }

  renderWallet() {
    const host = el("walletBox");
    if (!host) return;
    const balance = this.wallet.balanceSol === null ? "—" : `${this.wallet.balanceSol.toFixed(3)} SOL`;
    const funded = (this.wallet.balanceSol || 0) >= 0.005;
    const faucet = this.wallet.address && !funded
      ? `<div class="faucet-help">
           <p><strong>Devnet SOL is needed for the transaction fee.</strong> The RPC faucet is closed on devnet, so the official faucet is one manual step:</p>
           <ol>
             <li>Copy the address below.</li>
             <li>Open <a href="https://faucet.solana.com/" target="_blank" rel="noopener">faucet.solana.com</a>, paste it, choose 1 SOL, Confirm Airdrop and finish the captcha.</li>
             <li>Come back and press Anchor; the balance here updates on the next attempt.</li>
           </ol>
         </div>`
      : "";
    host.innerHTML = `
      <div class="wallet-row"><span class="muted">Mode</span><strong>${esc(this.wallet.mode)}</strong></div>
      <div class="wallet-row"><span class="muted">Address</span><strong class="mono">${this.wallet.address ? esc(`${this.wallet.address.slice(0, 8)}…${this.wallet.address.slice(-6)}`) : "none yet"}</strong></div>
      <div class="wallet-row"><span class="muted">Devnet balance</span><strong>${esc(balance)}</strong></div>
      ${this.wallet.address ? `<div class="row-actions"><button type="button" class="btn btn-small" data-copy="${esc(this.wallet.address)}">Copy address</button><a class="btn btn-small" href="https://faucet.solana.com/" target="_blank" rel="noopener">Open faucet</a>${this.wallet.address ? `<a class="btn btn-small" href="https://explorer.solana.com/address/${esc(this.wallet.address)}?cluster=devnet" target="_blank" rel="noopener">Explorer</a>` : ""}</div>` : ""}
      ${faucet}`;
    host.querySelector("[data-copy]")?.addEventListener("click", async (event) => {
      const address = event.currentTarget.dataset.copy;
      try {
        await navigator.clipboard.writeText(address);
        event.currentTarget.textContent = "Copied";
      } catch {
        event.currentTarget.textContent = "Select the address above";
      }
    });
  }
}

export function ensurePage() {
  if (!App.page) App.page = new Page();
  return App.page;
}

// Start the console when this module is loaded by the page. The assistant's action module
// imports the same URL, so it shares this one page object.
if (typeof window !== "undefined") {
  window.ML = App;
  const start = () => ensurePage().boot().catch((error) => {
    console.error("The MoneyLock console did not start", error);
    const status = document.getElementById("pageStatus");
    if (status) status.textContent = `The console did not start: ${error.message || error}`;
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}
