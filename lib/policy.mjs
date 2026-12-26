// Cover is counted in Vietnamese calendar days (UTC+7, no daylight saving).
const DAY = 86_400_000;
const HOUR = 3_600_000;

export const WAITING_DAYS = 7;
export const COVER_DAYS = 7;
export const SETTLE_HOUR = 6;

export const vnDate = (ms = Date.now()) => new Date(ms + 7 * HOUR).toISOString().slice(0, 10);
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export function coverWindow(paidAtMs) {
  const firstDay = addDays(vnDate(paidAtMs), WAITING_DAYS);
  return { firstDay, lastDay: addDays(firstDay, COVER_DAYS - 1) };
}

// A day is settled from 06:00 the next morning, once the evening weather run is in.
export const lastFinalDay = (nowMs = Date.now()) => vnDate(nowMs - SETTLE_HOUR * HOUR - DAY);

export function coverState(policy, nowMs = Date.now()) {
  if (!policy.paidAt) return 'awaiting_premium';
  const today = vnDate(nowMs);
  if (today < policy.firstDay) return 'waiting';
  return today <= policy.lastDay ? 'live' : 'ended';
}

// Covered, finished days that have not been settled yet, oldest first.
export function daysToSettle(policy, nowMs = Date.now()) {
  if (!policy.paidAt) return [];
  const final = lastFinalDay(nowMs);
  const until = policy.lastDay < final ? policy.lastDay : final;
  const days = [];
  for (let d = policy.settledThrough ? addDays(policy.settledThrough, 1) : policy.firstDay; d <= until; d = addDays(d, 1)) days.push(d);
  return days;
}

export function pickReplayDay(triggers, policy) {
  const used = new Set(policy.payouts.filter((p) => p.simulated).map((p) => p.rainDate));
  return triggers.find((t) => t.date < policy.firstDay && !used.has(t.date)) || null;
}
