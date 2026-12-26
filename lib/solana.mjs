// Devnet SPL transfers with a memo. web3.js loads on first use, so the page is served while the machine wakes.
import { HttpError } from './errors.mjs';

const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ACCOUNT_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const TRANSFER = 3;
const UNITS = 1e6;
const POLL_MS = 1500;
const CONFIRM_TIMEOUT_MS = 75_000;
const PARSED = { maxSupportedTransactionVersion: 0, commitment: 'confirmed' };

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
let ctx = null;

export const settlementConfigured = () => Boolean(process.env.DEMO_MINT && process.env.POOL_SECRET && process.env.VENDOR_SECRET);
export const explorerTx = (signature) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
const explorerAccount = (address) => `https://explorer.solana.com/address/${address}?cluster=devnet`;

async function connect() {
  const [web3, { default: bs58 }] = await Promise.all([import('@solana/web3.js'), import('bs58')]);
  const keypair = (json) => web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(json)));
  const pool = keypair(process.env.POOL_SECRET);
  const vendor = keypair(process.env.VENDOR_SECRET);
  const mint = new web3.PublicKey(process.env.DEMO_MINT);
  const token = new web3.PublicKey(TOKEN_PROGRAM);
  const accountOf = (owner) => web3.PublicKey.findProgramAddressSync([owner, token, mint].map((k) => k.toBuffer()), new web3.PublicKey(ACCOUNT_PROGRAM))[0];
  return {
    web3, bs58, pool, vendor, mint, token,
    conn: new web3.Connection(process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com', 'confirmed'),
    poolAta: accountOf(pool.publicKey),
    vendorAta: accountOf(vendor.publicKey),
  };
}

function context() {
  if (!settlementConfigured()) throw new HttpError(503, 'Devnet settlement is not configured on this server.');
  ctx ??= connect().catch((err) => { ctx = null; throw err; });
  return ctx;
}

export const warmSolana = () => (settlementConfigured() ? context() : null);

function transferInstruction({ web3, token }, source, target, owner, amountUsdc) {
  const data = Buffer.alloc(9);
  data.writeUInt8(TRANSFER);
  data.writeBigUInt64LE(BigInt(Math.round(amountUsdc * UNITS)), 1);
  const account = (pubkey, isSigner) => ({ pubkey, isSigner, isWritable: !isSigner });
  return new web3.TransactionInstruction({ programId: token, keys: [account(source, false), account(target, false), account(owner, true)], data });
}

// Signs first and reports the signature through onSigned before broadcasting, so a crash never hides a payment.
export async function transfer({ from, amountUsdc, memo, onSigned }) {
  const c = await context();
  const { web3, bs58, conn, pool, vendor, poolAta, vendorAta } = c;
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const [owner, source, target] = from === 'pool' ? [pool, poolAta, vendorAta] : [vendor, vendorAta, poolAta];
  const tx = new web3.Transaction({ feePayer: pool.publicKey, blockhash, lastValidBlockHeight }).add(
    new web3.TransactionInstruction({ programId: new web3.PublicKey(MEMO_PROGRAM), keys: [], data: Buffer.from(memo, 'utf8') }),
    transferInstruction(c, source, target, owner.publicKey, amountUsdc),
  );
  tx.sign(...(owner === pool ? [pool] : [pool, owner]));
  const signature = bs58.encode(tx.signature);
  onSigned?.({ signature, lastValidBlockHeight });

  const started = performance.now();
  const pushed = new Promise((resolve) => { conn.onSignature(signature, ({ err }) => resolve(err ? 'failed' : 'confirmed'), 'confirmed'); });
  await conn.sendRawTransaction(tx.serialize(), { maxRetries: 5 });
  while (performance.now() - started < CONFIRM_TIMEOUT_MS) {
    const status = await Promise.race([pushed, sleep(POLL_MS).then(() => signatureState(signature))]);
    if (status === 'failed') throw new HttpError(502, 'Solana rejected the transaction.');
    if (status === 'confirmed') return { signature, confirmMs: Math.round(performance.now() - started) };
  }
  throw new HttpError(504, 'Devnet did not confirm the transaction in time.');
}

export async function signatureState(signature, { history = false } = {}) {
  const { conn } = await context();
  const { value: [status] } = await conn.getSignatureStatuses([signature], { searchTransactionHistory: history });
  if (!status) return 'unknown';
  if (status.err) return 'failed';
  return status.confirmationStatus === 'processed' ? 'processed' : 'confirmed';
}

export async function blockHeight() {
  return (await context()).conn.getBlockHeight('confirmed');
}

const memoOf = (tx) => tx.transaction.message.instructions.find((ix) => String(ix.programId) === MEMO_PROGRAM)?.parsed ?? null;

// How many token units an account gained in a parsed transaction.
function unitsGained(tx, account) {
  const index = tx.transaction.message.accountKeys.findIndex((k) => String(k.pubkey) === account);
  const units = (balances) => BigInt(balances?.find((b) => b.accountIndex === index)?.uiTokenAmount.amount ?? 0);
  return units(tx.meta.postTokenBalances) - units(tx.meta.preTokenBalances);
}

// Anyone can copy a memo, so a transfer only counts when our key signed it and the exact amount arrived.
export const isOurTransfer = (tx, { memo, signer, receiver, amountUsdc }) => Boolean(tx) && !tx.meta.err && memoOf(tx) === memo
  && tx.transaction.message.accountKeys.some((k) => k.signer && String(k.pubkey) === signer)
  && unitsGained(tx, receiver) === BigInt(Math.round(amountUsdc * UNITS));

// The memo is the idempotency key: a transfer that already exists on chain is never sent again.
export async function findTransfer({ from, memo, amountUsdc, since }) {
  const { conn, pool, vendor, poolAta, vendorAta } = await context();
  const [signer, receiver] = (from === 'pool' ? [pool.publicKey, vendorAta] : [vendor.publicKey, poolAta]).map(String);
  let before;
  for (;;) {
    const page = await conn.getSignaturesForAddress(poolAta, { limit: 1000, before }, 'confirmed');
    for (const { signature } of page.filter((s) => !s.err && s.memo?.endsWith(memo))) {
      const tx = await conn.getParsedTransaction(signature, PARSED);
      if (isOurTransfer(tx, { memo, signer, receiver, amountUsdc })) return signature;
    }
    if (page.length < 1000 || (page.at(-1).blockTime ?? Infinity) * 1000 < since) return null;
    before = page.at(-1).signature;
  }
}

export async function verifySignature(signature) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) throw new HttpError(400, 'That is not a Solana signature.');
  const { conn, vendorAta } = await context();
  const tx = await conn.getParsedTransaction(signature, PARSED);
  if (!tx) return { signature, found: false, explorerUrl: explorerTx(signature) };
  return {
    signature,
    found: true,
    ok: !tx.meta.err,
    slot: tx.slot,
    blockTime: tx.blockTime,
    memo: memoOf(tx),
    vendorDeltaUsdc: Number(unitsGained(tx, String(vendorAta))) / UNITS,
    feeLamports: tx.meta.fee,
    explorerUrl: explorerTx(signature),
  };
}

export async function poolState() {
  if (!settlementConfigured()) return { configured: false };
  const { conn, mint, pool, vendor, poolAta } = await context();
  const [tokens, lamports] = await Promise.all([conn.getTokenAccountBalance(poolAta), conn.getBalance(pool.publicKey)]);
  const balanceUsdc = Number(tokens.value.uiAmountString);
  return {
    configured: true,
    cluster: 'devnet',
    mint: mint.toBase58(),
    pool: pool.publicKey.toBase58(),
    demoVendor: vendor.publicKey.toBase58(),
    balanceUsdc,
    sol: lamports / 1e9,
    low: balanceUsdc < 100 || lamports < 5_000_000,
    explorerUrl: explorerAccount(pool.publicKey.toBase58()),
  };
}
