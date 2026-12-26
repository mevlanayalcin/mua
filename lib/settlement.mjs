import { coverWindow, daysToSettle, lastFinalDay, pickReplayDay, vnDate } from './policy.mjs';
import { HttpError } from './errors.mjs';

export const REPLAYS_PER_COVER = 5;
export const DEMO_TRANSFERS_PER_DAY = 1000;

// chain, store and rainfall are passed in so the money rules can be tested without a network.
export function createSettlement({ chain, store, dailyTotals, triggerDays, now = Date.now }) {
  const queues = new Map();
  let running = null;
  let lastRun = null;

  // One operation at a time per cover: two clicks or two settlement calls can never pay twice.
  function exclusive(id, work) {
    const next = (queues.get(id) || Promise.resolve()).then(work);
    const settled = next.catch(() => {});
    queues.set(id, settled);
    settled.then(() => { if (queues.get(id) === settled) queues.delete(id); });
    return next;
  }

  function load(id) {
    const cover = store.getPolicy(id);
    if (!cover) throw new HttpError(404, 'No such cover.');
    return cover;
  }

  // Visitors can start transfers, so premiums and replays share a daily limit. Owed payouts do not use it.
  function spendDemoTransfer() {
    if (store.countDemoTransfer(vnDate(now())) > DEMO_TRANSFERS_PER_DAY) throw new HttpError(429, 'The demo has reached its daily limit. Try again tomorrow.');
  }

  // Sends once. The signature is saved before broadcast, so an answer that never came is resolved before anything new is sent.
  async function send(id, transfer) {
    const { inflight } = load(id);
    if (inflight) {
      const state = await chain.signatureState(inflight.signature, { history: true });
      if (state === 'processed' || (state === 'unknown' && (await chain.blockHeight()) <= inflight.lastValidBlockHeight)) return null;
      if (state === 'confirmed' && inflight.memo === transfer.memo) return { signature: inflight.signature };
    }
    return chain.transfer({ ...transfer, onSigned: (signed) => store.updatePolicy(id, { inflight: { memo: transfer.memo, ...signed } }) });
  }

  function recordPayout(id, day, tx, simulated) {
    const cover = load(id);
    const payout = {
      rainDate: day.date, rainMm: day.mm, amountUsdc: cover.payoutUsdc, amountVnd: cover.payoutVnd,
      tx: tx.signature, confirmMs: tx.confirmMs ?? null, simulated, at: new Date(now()).toISOString(),
    };
    store.updatePolicy(id, { payouts: [...cover.payouts, payout], inflight: null });
    store.addFeed({ type: simulated ? 'replay' : 'payout', policyId: id, city: cover.city, cityName: cover.cityName, ...payout });
    return payout;
  }

  const payPremium = (id) => exclusive(id, async () => {
    const cover = load(id);
    if (cover.paidAt) throw new HttpError(409, 'The premium for this cover is already paid.');
    if (coverWindow(now()).firstDay !== cover.firstDay) throw new HttpError(409, 'This price was for another week. Write the cover again.');
    if (!cover.inflight) spendDemoTransfer();
    const tx = await send(id, { from: 'vendor', amountUsdc: cover.premiumUsdc, memo: `mua:premium:${id}` });
    if (!tx) throw new HttpError(409, 'The premium is still being confirmed. Try again in a minute.');
    store.updatePolicy(id, { paidAt: new Date(now()).toISOString(), premiumTx: tx.signature, premiumConfirmMs: tx.confirmMs ?? null, inflight: null });
    store.addFeed({
      type: 'premium', policyId: id, city: cover.city, cityName: cover.cityName,
      amountUsdc: cover.premiumUsdc, amountVnd: cover.premiumVnd, tx: tx.signature, confirmMs: tx.confirmMs ?? null,
    });
    return load(id);
  });

  const replay = (id) => exclusive(id, async () => {
    const cover = load(id);
    if (!cover.paidAt) throw new HttpError(409, 'Pay the premium first.');
    if (cover.payouts.filter((p) => p.simulated).length >= REPLAYS_PER_COVER) throw new HttpError(429, 'This cover has used its five replays.');
    const day = pickReplayDay(await triggerDays(cover.city), cover);
    if (!day) throw new HttpError(409, 'No unused rain day left to replay in this city.');
    if (!cover.inflight) spendDemoTransfer();
    const tx = await send(id, { from: 'pool', amountUsdc: cover.payoutUsdc, memo: `mua:sim-payout:${id}:${day.date}` });
    if (!tx) throw new HttpError(409, 'The last transfer is still being confirmed. Try again in a minute.');
    return { payout: recordPayout(id, day, tx, true), policy: load(id) };
  });

  // Walks the finished days in order and stops at the first one without a total or with an unresolved payout.
  // The first total read after 06:00 counts; a later correction does not reopen a day.
  const settleCover = (id, totals) => exclusive(id, async () => {
    let paid = 0;
    for (const date of daysToSettle(load(id), now())) {
      const mm = totals[date];
      if (mm == null) break;
      if (mm >= load(id).thresholdMm) {
        const transfer = { from: 'pool', amountUsdc: load(id).payoutUsdc, memo: `mua:payout:${id}:${date}` };
        const existing = await chain.findTransfer({ ...transfer, since: Date.parse(date) });
        const tx = existing ? { signature: existing } : await send(id, transfer);
        if (!tx) break;
        recordPayout(id, { date, mm }, tx, false);
        paid += 1;
      }
      store.updatePolicy(id, { settledThrough: date });
    }
    return paid;
  });

  async function run() {
    const due = store.listPolicies().filter((p) => daysToSettle(p, now()).length);
    const summary = { at: new Date(now()).toISOString(), finalDay: lastFinalDay(now()), checked: due.length, paid: 0, waiting: 0, errors: 0 };
    for (const city of new Set(due.map((p) => p.city))) {
      const covers = due.filter((p) => p.city === city);
      const days = covers.flatMap((p) => daysToSettle(p, now())).sort();
      try {
        const totals = await dailyTotals(city, days[0], days.at(-1));
        for (const { id } of covers) {
          try {
            summary.paid += await settleCover(id, totals);
            if (daysToSettle(load(id), now()).length) summary.waiting += 1;
          } catch {
            summary.errors += 1;
          }
        }
      } catch {
        summary.errors += covers.length;
      }
    }
    lastRun = summary;
    return summary;
  }

  // Safe for anyone to call: overlapping calls share one run, and only owed days are ever paid.
  const settleAll = () => { running ??= run().finally(() => { running = null; }); return running; };

  return { payPremium, replay, settleAll, lastRun: () => lastRun };
}
