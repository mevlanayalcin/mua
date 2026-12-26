import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CITIES, PAYOUT_TIERS_VND, THRESHOLD_MM, getCity } from './cities.mjs';
import { DATA_DIR, readJson, writeJson } from './store.mjs';
import { addDays, coverWindow, vnDate } from './policy.mjs';
import { analyse, weekPrice, yearSummary } from './price.mjs';
import { HttpError } from './errors.mjs';

const SEED_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'seed');
const TZ = 'Asia%2FHo_Chi_Minh';
const MODEL = 'ecmwf_ifs';
const RECORD_START = '2017-01-01';
const REVISION_DAYS = 7;
const BOARD_FRESH_MS = 5 * 60_000;
const BOARD_STALE_MS = 60 * 60_000;
const FX_FRESH_MS = 6 * 3_600_000;

const round = (n, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;
const vnClock = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(11, 16);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

async function fetchJson(url, timeoutMs = 20_000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new HttpError(503, `Weather or currency data is unavailable (${res.status}).`);
  return res.json();
}

function requireCity(slug) {
  const city = getCity(slug);
  if (!city) throw new HttpError(400, 'Unknown city.');
  return city;
}

/* Rain record: one model prices the cover, settles it and fills today's board. */

const archive = (city, from, to, extra = '') => fetchJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${city.lat}&longitude=${city.lon}`
  + `&start_date=${from}&end_date=${to}&daily=precipitation_sum${extra}&models=${MODEL}&timezone=${TZ}`);

// Only days with all 24 hours in, so a half-published day is never settled as a dry one.
export function completeDays({ daily, hourly }) {
  const complete = (i) => daily.precipitation_sum[i] != null && hourly.precipitation.slice(i * 24, i * 24 + 24).filter((mm) => mm != null).length === 24;
  return Object.fromEntries(daily.time.flatMap((date, i) => (complete(i) ? [[date, daily.precipitation_sum[i]]] : [])));
}

export const dailyTotals = async (slug, from, to) => completeDays(await archive(requireCity(slug), from, to, '&hourly=precipitation'));

const records = new Map();
const refreshing = new Map();
const fileFor = (dir, slug) => path.join(dir, `rain-${slug}.json`);
const lastDate = (record) => addDays(record.from, record.mm.length - 1);

async function refresh(city, known) {
  const yesterday = addDays(vnDate(), -1);
  const from = known ? addDays(lastDate(known), 1 - REVISION_DAYS) : RECORD_START;
  const { daily } = await archive(city, from, yesterday);
  const record = { from: RECORD_START, mm: [...(known ? known.mm.slice(0, daysBetween(RECORD_START, from)) : []), ...daily.precipitation_sum] };
  writeJson(fileFor(DATA_DIR, city.slug), record);
  records.set(city.slug, { record, rain: analyse(record, THRESHOLD_MM) });
  return records.get(city.slug).rain;
}

function refreshOnce(city, known) {
  if (!refreshing.has(city.slug)) refreshing.set(city.slug, refresh(city, known).finally(() => refreshing.delete(city.slug)));
  return refreshing.get(city.slug);
}

// Answers from memory, disk or the bundled copy at once, and adds missing days in the background.
export async function getRain(slug) {
  const city = requireCity(slug);
  if (!records.has(slug)) {
    const record = readJson(fileFor(DATA_DIR, slug)) || readJson(fileFor(SEED_DIR, slug));
    if (!record) return refreshOnce(city);
    records.set(slug, { record, rain: analyse(record, THRESHOLD_MM) });
  }
  const { record, rain } = records.get(slug);
  if (lastDate(record) < addDays(vnDate(), -1)) refreshOnce(city, record).catch(() => {});
  return rain;
}

export const triggerDays = async (slug) => (await getRain(slug)).triggers;

/* Currency */

let fx = readJson(path.join(DATA_DIR, 'fx.json'));

export async function getFx() {
  if (fx && Date.now() - fx.at < FX_FRESH_MS) return fx;
  try {
    const { rates } = await fetchJson('https://open.er-api.com/v6/latest/USD', 8_000);
    if (!(rates?.VND > 10_000 && rates.VND < 100_000)) throw new HttpError(503, 'Currency data is unavailable.');
    fx = { usdVnd: rates.VND, at: Date.now() };
    writeJson(path.join(DATA_DIR, 'fx.json'), fx);
  } catch (err) {
    if (!fx) throw err;
  }
  return fx;
}

/* Quote for a week that starts after the waiting period */

export async function getQuote(slug, payoutVnd) {
  const city = requireCity(slug);
  if (!PAYOUT_TIERS_VND.includes(payoutVnd)) throw new HttpError(400, 'Choose 50,000, 100,000 or 200,000 VND.');
  const [rain, { usdVnd }] = await Promise.all([getRain(slug), getFx()]);
  const window = coverWindow(Date.now());
  const premiumVnd = weekPrice(rain.chance, window.firstDay, payoutVnd);
  return {
    city: city.slug, cityName: city.name, thresholdMm: THRESHOLD_MM, ...window,
    payoutVnd, payoutUsdc: round(payoutVnd / usdVnd, 2), premiumVnd, premiumUsdc: round(premiumVnd / usdVnd, 2), usdVnd,
    record: { from: rain.from, to: rain.to, worstFortnight: rain.worstFortnight, ...yearSummary(rain, payoutVnd) },
  };
}

/* Today's board */

async function readCity(city) {
  const [raw, rain] = await Promise.all([
    fetchJson(`https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}`
      + `&current=precipitation&hourly=precipitation&daily=precipitation_sum&forecast_days=6&models=${MODEL}&timezone=${TZ}`),
    getRain(city.slug).catch(() => null),
  ]);
  const now = `${raw.current.time.slice(0, 13)}:00`;
  const today = raw.current.time.slice(0, 10);
  const soFar = raw.hourly.time.reduce((total, t, i) => (t.startsWith(today) && t <= now ? total + (raw.hourly.precipitation[i] || 0) : total), 0);
  return {
    slug: city.slug,
    name: city.name,
    soFarMm: round(soFar),
    forecast: raw.daily.time.map((date, i) => ({ date, mm: round(raw.daily.precipitation_sum[i] || 0) })),
    lastTrigger: rain?.triggers[0] || null,
  };
}

let board = null;
let boardRun = null;

function refreshBoard() {
  boardRun ??= Promise.all(CITIES.map((c) => readCity(c)))
    .then((cities) => { board = { at: Date.now(), clock: vnClock(), today: vnDate(), thresholdMm: THRESHOLD_MM, cities }; return board; })
    .finally(() => { boardRun = null; });
  return boardRun;
}

export async function getBoard() {
  const age = board ? Date.now() - board.at : Infinity;
  if (age < BOARD_FRESH_MS) return board;
  if (age < BOARD_STALE_MS) {
    refreshBoard().catch(() => {});
    return { ...board, stale: true };
  }
  return refreshBoard();
}

export const warmWeather = () => Promise.allSettled([getFx(), getBoard()]);
