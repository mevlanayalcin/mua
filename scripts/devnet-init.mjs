// Creates the demo wallets and test token on Solana devnet and writes .env.devnet.
// Run once to get the address to fund, then again after funding it.
import fs from 'node:fs';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';

const FILE = '.env.devnet';
const env = Object.fromEntries((fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const save = () => fs.writeFileSync(FILE, `${Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n')}\n`, { mode: 0o600 });
const wallet = (name) => {
  env[name] ??= JSON.stringify([...Keypair.generate().secretKey]);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(env[name])));
};

const pool = wallet('POOL_SECRET');
const vendor = wallet('VENDOR_SECRET');
save();

const conn = new Connection(process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com', 'confirmed');
if ((await conn.getBalance(pool.publicKey)) < 0.03 * LAMPORTS_PER_SOL) {
  console.log(`Fund this address with devnet SOL, then run again: ${pool.publicKey.toBase58()}`);
  process.exit(0);
}

const mint = env.DEMO_MINT ? new PublicKey(env.DEMO_MINT) : await createMint(conn, pool, pool.publicKey, null, 6);
env.DEMO_MINT = mint.toBase58();
save();
for (const [owner, amount] of [[pool.publicKey, 5_000_000_000n], [vendor.publicKey, 200_000_000n]]) {
  const account = await getOrCreateAssociatedTokenAccount(conn, pool, mint, owner);
  if (account.amount < amount / 2n) await mintTo(conn, pool, mint, account.address, pool, amount);
}
if ((await conn.getBalance(vendor.publicKey)) < 0.001 * LAMPORTS_PER_SOL) {
  await sendAndConfirmTransaction(conn, new Transaction().add(SystemProgram.transfer({ fromPubkey: pool.publicKey, toPubkey: vendor.publicKey, lamports: 0.002 * LAMPORTS_PER_SOL })), [pool]);
}
console.log(`Ready. Test token ${mint.toBase58()}, pool ${pool.publicKey.toBase58()}. Start with: npm start`);
