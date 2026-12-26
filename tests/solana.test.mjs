import test from 'node:test';
import assert from 'node:assert/strict';
import { isOurTransfer } from '../lib/solana.mjs';

const want = { memo: 'mua:payout:a:2027-01-04', signer: 'POOL', receiver: 'VENDOR_TOKENS', amountUsdc: 3.85 };

function parsed({ signer = 'POOL', memo = want.memo, gained = 3_850_000, err = null } = {}) {
  const balance = (amount) => [{ accountIndex: 1, uiTokenAmount: { amount: String(amount) } }];
  return {
    meta: { err, preTokenBalances: balance(1_000_000), postTokenBalances: balance(1_000_000 + gained) },
    transaction: {
      message: {
        accountKeys: [{ pubkey: signer, signer: true }, { pubkey: 'VENDOR_TOKENS', signer: false }, { pubkey: 'POOL', signer: signer === 'POOL' }],
        instructions: [{ programId: 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', parsed: memo }],
      },
    },
  };
}

test('a transfer signed by the pool for the exact amount counts', () => {
  assert.equal(isOurTransfer(parsed(), want), true);
});

test('a stranger who copies the memo cannot mark a payout as sent', () => {
  assert.equal(isOurTransfer(parsed({ signer: 'STRANGER', gained: 0 }), want), false);
  assert.equal(isOurTransfer(parsed({ signer: 'STRANGER' }), want), false);
});

test('a wrong amount, another memo, a failed or a missing transaction does not count', () => {
  assert.equal(isOurTransfer(parsed({ gained: 0 }), want), false);
  assert.equal(isOurTransfer(parsed({ memo: 'mua:payout:a:2027-01-05' }), want), false);
  assert.equal(isOurTransfer(parsed({ err: { InstructionError: [0, 'x'] } }), want), false);
  assert.equal(isOurTransfer(null, want), false);
});
