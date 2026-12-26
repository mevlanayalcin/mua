import { COVER_DAYS, addDays } from './policy.mjs';

// How many days either side of a date count as the same season.
const SEASON_DAYS = 15;
export const LOADING_RATE = 0.25;
const MIN_PREMIUM_VND = 5_000;
const ROUND_VND = 1_000;

const dayOfYear = (date) => Math.round((Date.parse(date) - Date.parse(`${date.slice(0, 4)}-01-01`)) / 86_400_000);
const sum = (list) => list.reduce((a, b) => a + b, 0);

// record: { from: first date, mm: one total per day, null where the source has a gap }
export function analyse(record, thresholdMm) {
  const days = record.mm.map((mm, i) => ({ date: addDays(record.from, i), mm })).filter((d) => d.mm != null);
  const perDay = Array.from({ length: 366 }, () => ({ days: 0, hits: 0 }));
  const perYear = {};
  for (const d of days) {
    const hit = d.mm >= thresholdMm;
    const slot = perDay[dayOfYear(d.date)];
    slot.days += 1;
    slot.hits += hit;
    perYear[d.date.slice(0, 4)] = (perYear[d.date.slice(0, 4)] || 0) + hit;
  }
  // Chance that a given day of the year reaches the trigger, never quite zero.
  const chance = perDay.map((_, day) => {
    const season = Array.from({ length: 2 * SEASON_DAYS + 1 }, (_x, k) => perDay[(day + k - SEASON_DAYS + 366) % 366]);
    return (sum(season.map((s) => s.hits)) + 0.5) / (sum(season.map((s) => s.days)) + 1);
  });
  const triggers = days.filter((d) => d.mm >= thresholdMm).reverse();
  let worst = { from: days[0].date, days: 0 };
  for (let i = 0; i + 14 <= days.length; i += 1) {
    const hits = days.slice(i, i + 14).filter((d) => d.mm >= thresholdMm).length;
    if (hits > worst.days) worst = { from: days[i].date, days: hits };
  }
  return { from: days[0].date, to: days.at(-1).date, chance, triggers, years: Object.entries(perYear).map(([year, hits]) => ({ year: Number(year), days: hits })), worstFortnight: worst };
}

const loaded = (expectedDays, payoutVnd) => expectedDays * payoutVnd * (1 + LOADING_RATE);

export function weekPrice(chance, firstDay, payoutVnd) {
  const expected = sum(Array.from({ length: COVER_DAYS }, (_, i) => chance[dayOfYear(addDays(firstDay, i))]));
  return Math.max(MIN_PREMIUM_VND, Math.ceil(loaded(expected, payoutVnd) / ROUND_VND) * ROUND_VND);
}

export function yearSummary(rain, payoutVnd) {
  const monthly = Array.from({ length: 12 }, (_, m) => weekPrice(rain.chance, `2027-${String(m + 1).padStart(2, '0')}-12`, payoutVnd));
  const yearVnd = Math.round(loaded(sum(rain.chance.slice(0, 365)), payoutVnd));
  const full = rain.years.filter((y) => y.year < Number(rain.to.slice(0, 4)) || rain.to.endsWith('12-31'));
  const ratios = full.map((y) => ({ year: y.year, ratio: Math.round((y.days * payoutVnd * 100) / yearVnd) }));
  return {
    monthly,
    yearVnd,
    averageDays: Math.round(sum(full.map((y) => y.days)) / full.length),
    lightestYear: ratios.reduce((a, b) => (b.ratio < a.ratio ? b : a)),
    heaviestYear: ratios.reduce((a, b) => (b.ratio > a.ratio ? b : a)),
  };
}
