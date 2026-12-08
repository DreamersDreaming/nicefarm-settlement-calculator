/* chain.mjs — the Solana side: wallet connect, Memo anchor, read-back verify.
   Devnet only. The window global `solanaWeb3` comes from vendor/solana-web3.iife.min.js. */

const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // mainnet mint the price refers to
const USDC_MINT_DEVNET = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"; // Circle USDC on devnet
const RPC = "https://api.devnet.solana.com";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function b58decode(str) {
  let n = 0n;
  for (const ch of str) {
    const i = B58.indexOf(ch);
    if (i < 0) throw new Error("bad base58");
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 255n));
    n >>= 8n;
  }
  for (const ch of str) {
    if (ch !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

export function getProvider() {
  const w = window;
  if (w.phantom?.solana?.isPhantom) return { provider: w.phantom.solana, name: "Phantom" };
  if (w.solflare?.isSolflare) return { provider: w.solflare, name: "Solflare" };
  if (w.solana?.isPhantom) return { provider: w.solana, name: "Phantom" };
  if (w.solana) return { provider: w.solana, name: "Solana wallet" };
  return null;
}

export function connection() {
  const w3 = window.solanaWeb3;
  return new w3.Connection(RPC, "confirmed");
}

export async function connect() {
  const found = getProvider();
  if (!found) throw new Error("no-wallet");
  const { provider, name } = found;
  const res = await provider.connect();
  const publicKey = res?.publicKey?.toString?.() || provider.publicKey?.toString?.() || "";
  if (!publicKey) throw new Error("wallet returned no public key");
  return { address: publicKey, name, provider };
}

/* Writes the record memo in a devnet transaction the visitor signs.
   Returns the signature. The fee is a few thousand lamports of test SOL. */
export async function anchor(provider, memo) {
  const w3 = window.solanaWeb3;
  const conn = connection();
  const payer = provider.publicKey;
  if (!payer) throw new Error("wallet is not connected");
  const ix = new w3.TransactionInstruction({
    keys: [],
    programId: new w3.PublicKey(MEMO_PROGRAM_ID),
    data: new TextEncoder().encode(memo),
  });
  const tx = new w3.Transaction().add(ix);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = payer;

  let signature;
  if (provider.signAndSendTransaction) {
    const out = await provider.signAndSendTransaction(tx);
    signature = typeof out === "string" ? out : out?.signature;
  } else {
    const signed = await provider.signTransaction(tx);
    signature = await conn.sendRawTransaction(signed.serialize(), { skipPreflight: false });
  }
  await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  return signature;
}

/* Reads a confirmed transaction and pulls the Memo program data back out. */
export async function readMemo(signature) {
  const w3 = window.solanaWeb3;
  const conn = connection();
  const tx = await conn.getTransaction(signature.trim(), {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx) return { found: false };
  const keys = (tx.transaction.message.staticAccountKeys || tx.transaction.message.accountKeys || []).map((k) =>
    k.toString ? k.toString() : String(k)
  );
  const memos = [];
  const compiled = tx.transaction.message.compiledInstructions || tx.transaction.message.instructions || [];
  for (const ix of compiled) {
    const programId =
      ix.programId?.toString?.() ||
      keys[ix.programIdIndex] ||
      "";
    if (programId === MEMO_PROGRAM_ID && ix.data) {
      const raw = typeof ix.data === "string" ? b58decode(ix.data) : ix.data;
      memos.push(new TextDecoder().decode(raw));
    }
  }
  return {
    found: true,
    slot: tx.slot,
    blockTime: tx.blockTime,
    memos,
    explorer: `https://explorer.solana.com/tx/${signature.trim()}?cluster=devnet`,
  };
}

/* Onchain reads that need no wallet: chain clock, and the two USDC mints —
   the devnet mint a devnet transfer would use, and the mainnet mint the
   Coingecko onchain price refers to (which on devnet is not an SPL mint). */
export async function readChainState() {
  const w3 = window.solanaWeb3;
  const conn = connection();
  const read = async (address) => {
    try {
      const res = await conn.getParsedAccountInfo(new w3.PublicKey(address), "confirmed");
      const value = res?.value;
      if (!value) return null;
      const parsed = value.data?.parsed;
      return {
        owner: value.owner?.toString?.() || String(value.owner),
        type: parsed?.type || null,
        info: parsed?.info || null,
      };
    } catch (e) {
      return null;
    }
  };
  const [slot, devnet, mainnet] = await Promise.all([
    conn.getSlot("confirmed"),
    read(USDC_MINT_DEVNET),
    read(USDC_MINT),
  ]);
  return { slot, devnet, mainnet };
}
