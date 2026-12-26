import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, weekPrice, yearSummary } from '../lib/price.mjs';
import { addDays } from '../lib/policy.mjs';
import { completeDays } from '../lib/weather.mjs';

// Three made-up years: every October day gets 20 mm, everything else stays dry.
const record = { from: '2023-01-01', mm: [] };
for (let d = record.from; d <= '2025-12-31'; d = addDays(d, 1)) record.mm.push(d.slice(5, 7) === '10' ? 20 : 19.9);

test('a day counts from exactly 20 mm', () => {
  const rain = analyse(record, 20);
  assert.equal(rain.triggers.length, 93);
  assert.equal(rain.triggers[0].date, '2025-10-31');
  assert.deepEqual(rain.years, [{ year: 2023, days: 31 }, { year: 2024, days: 31 }, { year: 2025, days: 31 }]);
  assert.equal(rain.worstFortnight.days, 14);
});

test('a wet week costs more than a dry one, and a dry one never goes below the minimum', () => {
  const { chance } = analyse(record, 20);
  const wet = weekPrice(chance, '2026-10-13', 100_000);
  assert.equal(weekPrice(chance, '2026-03-02', 100_000), 5_000);
  assert.ok(wet > 780_000 && wet <= 875_000, `seven near-certain days plus 25%, got ${wet}`);
  assert.equal(wet % 1_000, 0);
});

test('a gap in the source is left out, not read as a dry day', () => {
  const gappy = { from: record.from, mm: record.mm.map((mm, i) => (addDays(record.from, i).startsWith('2024-10') ? null : mm)) };
  const rain = analyse(gappy, 20);
  assert.equal(rain.years.find((y) => y.year === 2024).days, 0);
  assert.ok(weekPrice(rain.chance, '2026-10-13', 100_000) > 780_000);
});

test('with 25% on top, an average year pays out about 80% of what it collects', () => {
  const s = yearSummary(analyse(record, 20), 100_000);
  assert.equal(s.averageDays, 31);
  assert.ok(Math.abs(s.heaviestYear.ratio - 80) <= 4, `got ${s.heaviestYear.ratio}`);
});

test('a day with a missing hour is not ready to settle', () => {
  const hours = Array(48).fill(1);
  hours[47] = null;
  assert.deepEqual(completeDays({ daily: { time: ['2026-12-25', '2026-12-26'], precipitation_sum: [24, 23] }, hourly: { precipitation: hours } }), { '2026-12-25': 24 });
});
