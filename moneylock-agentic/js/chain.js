// Solana Devnet plumbing: connection, a throwaway demo wallet, Memo transactions and
// on-chain read-back.
//
// Nothing is spent but devnet SOL, which has no value. The site never asks for a seed
// phrase or a private key in text: it either uses a throwaway key pair that this browser
// generates and keeps in localStorage, or the visitor's own wallet extension, which signs
// in the extension. No key ever leaves the browser.

export const RPC_ENDPOINT = "https://api.devnet.solana.com";
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const EXPLORER = "https://explorer.solana.com";
export const CLUSTER = "devnet";

const WALLET_KEY = "moneylock_agentic_demo_wallet_v1";
const AIRDROP_SOL = 1;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Chain {
  static get web3() {
    return typeof window !== "undefined" ? window.solanaWeb3 : undefined;
  }

  static available() {
    return Boolean(Chain.web3 && Chain.web3.Connection);
  }

  static connection() {
    if (!Chain.available()) throw new Error("The Solana web3 library did not load, so on-chain features are off.");
    return new Chain.web3.Connection(RPC_ENDPOINT, "confirmed");
  }

  /** Cluster health, for the page's status chip. Never throws. */
  static async status() {
    try {
      const connection = Chain.connection();
      const [slot, version] = await Promise.all([connection.getSlot(), connection.getVersion()]);
      return { ok: true, slot, version: version["solana-core"] || "", endpoint: RPC_ENDPOINT };
    } catch (error) {
      return { ok: false, detail: error?.message || String(error), endpoint: RPC_ENDPOINT };
    }
  }

  /** The token a page-provided wallet announces, if one is installed. */
  static browserWallet() {
    if (typeof window === "undefined") return null;
    if (window.phantom?.solana?.isPhantom) return { name: "Phantom", provider: window.phantom.solana, direct: true };
    if (window.solflare?.isSolflare) return { name: "Solflare", provider: window.solflare, direct: true };
    if (window.solana?.isPhantom || window.solana?.connect) return { name: "Browser wallet", provider: window.solana, direct: false };
    return null;
  }

  /** The stored throwaway wallet for this browser, if it was created before. */
  static loadDemoWallet() {
    try {
      const saved = JSON.parse(localStorage.getItem(WALLET_KEY) || "null");
      if (!saved || !Array.isArray(saved.secretKey) || saved.secretKey.length !== 64) return null;
      const keypair = Chain.web3.Keypair.fromSecretKey(Uint8Array.from(saved.secretKey));
      return { keypair, address: keypair.publicKey.toBase58() };
    } catch {
      return null;
    }
  }

  /** Create (or re-load) the throwaway wallet and make sure it holds a little devnet SOL. */
  static async ensureDemoWallet({ requestAirdrop = true } = {}) {
    const existing = Chain.loadDemoWallet();
    const keypair = existing ? existing.keypair : Chain.web3.Keypair.generate();
    const address = keypair.publicKey.toBase58();
    if (!existing) {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ secretKey: [...keypair.secretKey], createdAt: new Date().toISOString() }));
    }
    const connection = Chain.connection();
    let lamports = await connection.getBalance(keypair.publicKey);
    let airdrop = null;
    if (lamports < 0.01 * Chain.web3.LAMPORTS_PER_SOL && requestAirdrop) {
      try {
        const signature = await connection.requestAirdrop(keypair.publicKey, AIRDROP_SOL * Chain.web3.LAMPORTS_PER_SOL);
        await Chain.waitForSignature(signature, 30000);
        const after = await connection.getBalance(keypair.publicKey);
        airdrop = { requestedSol: AIRDROP_SOL, signature, balanceSol: after / Chain.web3.LAMPORTS_PER_SOL };
        lamports = after;
      } catch (error) {
        const detail = error?.message || String(error);
        airdrop = {
          requestedSol: AIRDROP_SOL,
          error: /410|faucet is closed/i.test(detail)
            ? `The devnet RPC faucet is closed (solana returns 410 "The RPC faucet is closed on this cluster"). The wallet exists; fund it at https://faucet.solana.com with the address ${address} (choose 1 SOL, confirm, finish the captcha).`
            : detail,
        };
      }
    }
    return { address, balanceSol: lamports / Chain.web3.LAMPORTS_PER_SOL, created: !existing, airdrop };
  }

  /** Ask the devnet faucet for SOL for an address through JSON-RPC. */
  static async requestAirdrop(address, sol = AIRDROP_SOL) {
    const connection = Chain.connection();
    const signature = await connection.requestAirdrop(new Chain.web3.PublicKey(address), sol * Chain.web3.LAMPORTS_PER_SOL);
    await Chain.waitForSignature(signature, 30000).catch(() => {});
    return { signature, sol };
  }

  /** Poll until a signature is confirmed, or the timeout passes. */
  static async waitForSignature(signature, timeoutMs = 45000) {
    const connection = Chain.connection();
    const started = Date.now();
    for (;;) {
      const result = await connection.getSignatureStatuses([signature]);
      const status = result?.value?.[0];
      if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
        if (status.err) throw new Error(`Transaction failed on-chain: ${JSON.stringify(status.err)}`);
        return status;
      }
      if (Date.now() - started > timeoutMs) return null;
      await sleep(1500);
    }
  }

  /**
   * Send a Memo to devnet.
   *
   * :param memo: The memo text.
   * :param mode: "demo" for the throwaway wallet, "wallet" for the visitor's extension.
   * :return: The signature, the slot and the signer's address.
   */
  static async sendMemo(memo, mode = "demo") {
    const connection = Chain.connection();
    const build = (publicKey) => new Chain.web3.Transaction().add(
      new Chain.web3.TransactionInstruction({
        keys: [{ pubkey: publicKey, isSigner: true, isWritable: true }],
        programId: new Chain.web3.PublicKey(MEMO_PROGRAM_ID),
        data: new TextEncoder().encode(memo),
      }),
    );

    if (mode === "wallet") {
      const wallet = Chain.browserWallet();
      if (!wallet) throw new Error("No browser wallet is connected.");
      const response = await wallet.provider.connect();
      const publicKey = new Chain.web3.PublicKey(response?.publicKey || wallet.provider.publicKey);
      const transaction = build(publicKey);
      const { blockhash } = await connection.getLatestBlockhash("confirmed");
      transaction.feePayer = publicKey;
      transaction.recentBlockhash = blockhash;
      const signed = await wallet.provider.signAndSendTransaction(transaction);
      const signature = signed?.signature || signed;
      const status = await Chain.waitForSignature(signature);
      return { signature, slot: status?.slot ?? null, signer: publicKey.toBase58(), wallet: wallet.name };
    }

    const wallet = Chain.loadDemoWallet() || await Chain.ensureDemoWallet();
    const keypair = wallet.keypair || Chain.loadDemoWallet().keypair;
    const lamports = await connection.getBalance(keypair.publicKey);
    if (lamports < 5000) {
      const funded = await Chain.ensureDemoWallet({ requestAirdrop: true });
      if (funded.balanceSol * Chain.web3.LAMPORTS_PER_SOL < 5000) {
        throw new Error(`The demo wallet has no devnet SOL for the fee (balance ${funded.balanceSol} SOL). The devnet faucet may be rate limiting this network; the visitor's own wallet can be used instead.`);
      }
    }
    const signature = await Chain.web3.sendAndConfirmTransaction(connection, build(keypair.publicKey), [keypair], { commitment: "confirmed" });
    const status = await Chain.waitForSignature(signature);
    return { signature, slot: status?.slot ?? null, signer: keypair.publicKey.toBase58(), wallet: "Demo devnet wallet" };
  }

  /**
   * Read a transaction back and pull the Memo out of it.
   *
   * :param signature: The transaction signature.
   * :return: The memo text, the slot and the block time.
   */
  static async readMemo(signature) {
    const connection = Chain.connection();
    const tx = await connection.getParsedTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx) throw new Error("No confirmed devnet transaction with that signature was found.");
    const instructions = (tx.transaction.message.instructions || []).concat(
      ((tx.meta || {}).innerInstructions || []).reduce((all, inner) => all.concat(inner.instructions || []), []),
    );
    let memo = null;
    for (const instruction of instructions) {
      if (instruction.program === "spl-memo" || instruction.programId === MEMO_PROGRAM_ID) {
        memo = instruction.parsed || memo;
      }
    }
    if (!memo && tx.meta?.logMessages) {
      for (const line of tx.meta.logMessages) {
        const found = line.match(/Memo \(len \d+\): "(.*)"$/);
        if (found) memo = found[1];
      }
    }
    if (!memo) throw new Error("That transaction carries no Memo instruction.");
    return {
      memo: String(memo),
      slot: tx.slot,
      blockTime: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null,
      explorer: Chain.explorerTx(signature),
    };
  }

  static explorerTx(signature) {
    return `${EXPLORER}/tx/${signature}?cluster=${CLUSTER}`;
  }

  static explorerAddress(address) {
    return `${EXPLORER}/address/${address}?cluster=${CLUSTER}`;
  }
}
