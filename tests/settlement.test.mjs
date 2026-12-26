import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_TRANSFERS_PER_DAY, createSettlement } from '../lib/settlement.mjs';
import { addDays, coverState, coverWindow, daysToSettle, lastFinalDay } from '../lib/policy.mjs';

const at = (vn) => Date.parse(`${vn}:00+07:00`);

function setup({ now = '2027-01-05T06:30', totals = {}, broadcast = async () => {} } = {}) {
  const policies = {
    a: {
      id: 'a', city: 'danang', cityName: 'Đà Nẵng', thresholdMm: 20, payoutVnd: 100_000, payoutUsdc: 3.85, premiumVnd: 59_000, premiumUsdc: 2.27,
      createdAt: '2026-12-27T02:59:00Z', paidAt: '2026-12-27T03:00:00Z', firstDay: '2027-01-03', lastDay: '2027-01-09', payouts: [],
    },
  };
  const s = { policies, totals, ledger: [], states: {}, height: 100, demo: 0, ms: at(now), broadcast, signed: 0 };
  const store = {
    getPolicy: (id) => policies[id] || null,
    listPolicies: () => Object.values(policies),
    updatePolicy: (id, patch) => Object.assign(policies[id], patch),
    addFeed: () => {},
    countDemoTransfer: () => { s.demo += 1; return s.demo; },
  };
  const chain = {
    async transfer({ memo, amountUsdc, onSigned }) {
      s.signed += 1;
      const signature = `sig${s.signed}`;
      onSigned({ signature, lastValidBlockHeight: 150 });
      await new Promise((r) => { setImmediate(r); });
      await s.broadcast(signature);
      s.ledger.push({ signature, memo, amountUsdc });
      return { signature, confirmMs: 900 };
    },
    findTransfer: async ({ memo }) => s.ledger.find((t) => t.memo === memo)?.signature || null,
    signatureState: async (sig) => s.states[sig] || 'unknown',
    blockHeight: async () => s.height,
  };
  s.settlement = createSettlement({
    chain, store, now: () => s.ms,
    dailyTotals: async () => s.totals,
    triggerDays: async () => [{ date: '2027-01-04', mm: 30 }, { date: '2026-11-28', mm: 32.8 }, { date: '2026-11-20', mm: 24 }],
  });
  return s;
}

const dry = (from, to) => { const t = {}; for (let d = from; d <= to; d = addDays(d, 1)) t[d] = 0; return t; };

test('cover starts on the seventh day after payment and lasts seven days', () => {
  assert.deepEqual(coverWindow(at('2026-12-27T00:00')), { firstDay: '2027-01-03', lastDay: '2027-01-09' });
  assert.deepEqual(coverWindow(at('2026-12-27T23:59')), { firstDay: '2027-01-03', lastDay: '2027-01-09' });
  const p = { paidAt: 'x', ...coverWindow(at('2026-12-27T10:00')) };
  assert.equal(coverState(p, at('2027-01-02T23:59')), 'waiting');
  assert.equal(coverState(p, at('2027-01-03T00:00')), 'live');
  assert.equal(coverState(p, at('2027-01-10T00:00')), 'ended');
});

test('a rain day can be settled from 06:00 the next morning, not before', () => {
  assert.equal(lastFinalDay(at('2027-01-05T05:59')), '2027-01-03');
  assert.equal(lastFinalDay(at('2027-01-05T06:00')), '2027-01-04');
});

test('only finished, covered days are looked at', () => {
  const { policies } = setup();
  assert.deepEqual(daysToSettle(policies.a, at('2027-01-03T12:00')), []);
  assert.deepEqual(daysToSettle(policies.a, at('2027-01-05T06:30')), ['2027-01-03', '2027-01-04']);
  assert.equal(daysToSettle(policies.a, at('2027-02-01T06:30')).at(-1), '2027-01-09');
  assert.deepEqual(daysToSettle({ ...policies.a, paidAt: null }, at('2027-02-01T06:30')), []);
});

test('20 mm pays and 19.9 mm does not', async () => {
  const s = setup({ totals: { '2027-01-03': 19.9, '2027-01-04': 20 } });
  await s.settlement.settleAll();
  assert.deepEqual(s.ledger.map((t) => t.memo), ['mua:payout:a:2027-01-04']);
});

test('each rain day is paid once, even when settlement is called many times at once', async () => {
  const s = setup({ totals: { '2027-01-03': 25, '2027-01-04': 40 } });
  await Promise.all([s.settlement.settleAll(), s.settlement.settleAll(), s.settlement.settleAll()]);
  await s.settlement.settleAll();
  assert.deepEqual(s.ledger.map((t) => t.memo), ['mua:payout:a:2027-01-03', 'mua:payout:a:2027-01-04']);
  assert.equal(s.policies.a.payouts.length, 2);
});

test('a day without a total holds the cover until the total arrives', async () => {
  const s = setup({ totals: { '2027-01-04': 40 } });
  assert.deepEqual(await s.settlement.settleAll().then((r) => [r.paid, r.waiting]), [0, 1]);
  s.totals['2027-01-03'] = 22;
  assert.deepEqual(await s.settlement.settleAll().then((r) => [r.paid, r.waiting]), [2, 0]);
});

test('a later correction does not reopen a settled day', async () => {
  const s = setup({ totals: { '2027-01-03': 19.5, '2027-01-04': 0 } });
  await s.settlement.settleAll();
  s.totals['2027-01-03'] = 21;
  await s.settlement.settleAll();
  assert.equal(s.ledger.length, 0);
});

test('a payout already on chain is recorded, not sent again', async () => {
  const s = setup({ totals: { '2027-01-03': 0, '2027-01-04': 40 } });
  s.ledger.push({ signature: 'earlier', memo: 'mua:payout:a:2027-01-04' });
  await s.settlement.settleAll();
  assert.equal(s.ledger.length, 1);
  assert.equal(s.policies.a.payouts[0].tx, 'earlier');
});

test('an unconfirmed payout blocks a new send until its blockhash expires', async () => {
  const s = setup({ totals: { '2027-01-03': 0, '2027-01-04': 40 }, broadcast: async () => { throw new Error('timeout'); } });
  assert.equal((await s.settlement.settleAll()).errors, 1);
  s.broadcast = async () => {};
  assert.deepEqual(await s.settlement.settleAll().then((r) => [r.paid, r.waiting]), [0, 1]);
  assert.equal(s.signed, 1);
  s.height = 151;
  assert.equal((await s.settlement.settleAll()).paid, 1);
  assert.equal(s.signed, 2);
});

test('a replay cannot start, or hide the record, while a payout is unresolved', async () => {
  const s = setup({ totals: { '2027-01-03': 0, '2027-01-04': 40 }, broadcast: async () => { throw new Error('timeout'); } });
  await s.settlement.settleAll();
  await assert.rejects(s.settlement.replay('a'), /still being confirmed/);
  assert.equal(s.policies.a.inflight.memo, 'mua:payout:a:2027-01-04');
  assert.equal(s.signed, 1);
});

test('an unconfirmed payout that did land keeps its original signature', async () => {
  const s = setup({ totals: { '2027-01-03': 0, '2027-01-04': 40 }, broadcast: async () => { throw new Error('timeout'); } });
  await s.settlement.settleAll();
  s.states.sig1 = 'confirmed';
  assert.equal((await s.settlement.settleAll()).paid, 1);
  assert.equal(s.signed, 1);
  assert.equal(s.policies.a.payouts[0].tx, 'sig1');
});

test('nothing is paid during the waiting period', async () => {
  const s = setup({ now: '2026-12-30T06:30', totals: { ...dry('2026-12-20', '2026-12-31'), '2026-12-28': 60 } });
  assert.equal((await s.settlement.settleAll()).checked, 0);
  assert.equal(s.ledger.length, 0);
});

const unpaid = (s) => Object.assign(s.policies.a, { paidAt: null, ...coverWindow(s.ms) });

test('two clicks on pay move the premium once', async () => {
  const s = setup();
  unpaid(s);
  const results = await Promise.allSettled([s.settlement.payPremium('a'), s.settlement.payPremium('a')]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected']);
  assert.equal(s.ledger.length, 1);
});

test('a premium that timed out but landed is not taken again', async () => {
  const s = setup({ broadcast: async () => { throw new Error('timeout'); } });
  unpaid(s);
  await assert.rejects(s.settlement.payPremium('a'), /timeout/);
  await assert.rejects(s.settlement.payPremium('a'), /still being confirmed/);
  s.states.sig1 = 'confirmed';
  assert.equal((await s.settlement.payPremium('a')).premiumTx, 'sig1');
  assert.equal(s.signed, 1);
});

test('a price quoted for one week cannot be paid the next day', async () => {
  const s = setup();
  unpaid(s);
  s.ms += 86_400_000;
  await assert.rejects(s.settlement.payPremium('a'), /another week/);
});

test('replays are marked, use days before the cover, and never count as live payouts', async () => {
  const s = setup();
  await s.settlement.replay('a');
  await s.settlement.replay('a');
  assert.deepEqual(s.ledger.map((t) => t.memo), ['mua:sim-payout:a:2026-11-28', 'mua:sim-payout:a:2026-11-20']);
  assert.ok(s.policies.a.payouts.every((p) => p.simulated));
  await assert.rejects(s.settlement.replay('a'), /No unused rain day/);
});

test('the daily demo limit stops visitors but never an owed payout', async () => {
  const s = setup({ totals: { '2027-01-03': 0, '2027-01-04': 40 } });
  s.demo = DEMO_TRANSFERS_PER_DAY;
  await assert.rejects(s.settlement.replay('a'), /daily limit/);
  assert.equal((await s.settlement.settleAll()).paid, 1);
});
