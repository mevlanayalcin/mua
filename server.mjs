import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { CITIES, DEFAULT_PAYOUT_VND, PAYOUT_TIERS_VND, THRESHOLD_MM } from './lib/cities.mjs';
import { coverState } from './lib/policy.mjs';
import { HttpError } from './lib/errors.mjs';
import * as store from './lib/store.mjs';
import * as chain from './lib/solana.mjs';
import { dailyTotals, getBoard, getQuote, triggerDays, warmWeather } from './lib/weather.mjs';
import { createSettlement } from './lib/settlement.mjs';
import { createAnswers } from './lib/answers.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const REQUESTS_PER_HOUR = 90;
const SETTLE_EVERY_MS = 30 * 60_000;
const POOL_FRESH_MS = 30_000;
const PAGES = { '/': '/index.html', '/vi': '/vi.html', '/deck': '/deck.html', '/hoi': '/hoi.html' };
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf',
};

const settlement = createSettlement({ chain, store, dailyTotals, triggerDays });
const answers = createAnswers();
const started = Date.now();
const requests = new Map();
let pool = null;

// Applies to everything that reaches Solana. Addresses stay in memory and are dropped every hour.
function limit(req) {
  const ip = req.headers['fly-client-ip'] || req.socket.remoteAddress;
  requests.set(ip, (requests.get(ip) || 0) + 1);
  if (requests.get(ip) > REQUESTS_PER_HOUR) throw new HttpError(429, 'Too many requests. Try again in an hour.');
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4096) throw new HttpError(413, 'Request is too large.');
  }
  try {
    return Object(JSON.parse(raw || '{}'));
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON.');
  }
}

const withLinks = (event) => ({ ...event, explorerUrl: chain.explorerTx(event.tx) });
const view = ({ inflight, ...p }) => ({
  ...p,
  state: coverState(p),
  premiumUrl: p.premiumTx && chain.explorerTx(p.premiumTx),
  payouts: p.payouts.map(withLinks),
});

const routes = {
  'GET /api/health': () => ({ ok: true, service: 'mua', uptimeSec: Math.round((Date.now() - started) / 1000), cluster: 'devnet', settlement: chain.settlementConfigured() }),
  'GET /api/board': () => getBoard(),
  'GET /api/quote': (q) => getQuote(q.get('city'), Number(q.get('payout') || DEFAULT_PAYOUT_VND)),
  'GET /api/config': () => ({
    cities: CITIES.map(({ slug, name }) => ({ slug, name })), payoutTiersVnd: PAYOUT_TIERS_VND, defaultPayoutVnd: DEFAULT_PAYOUT_VND,
    thresholdMm: THRESHOLD_MM,
  }),
  'GET /api/pool': async () => {
    if (!pool || Date.now() - pool.at > POOL_FRESH_MS) pool = { at: Date.now(), ...await chain.poolState() };
    return pool;
  },
  'GET /api/receipts': (q) => ({ items: store.getFeed(Math.min(50, Number(q.get('limit')) || 12)).map(withLinks), lastSettlement: settlement.lastRun() }),
  'GET /api/verify': (q) => chain.verifySignature(q.get('signature') || ''),
  'POST /api/settle': () => settlement.settleAll(),
  'GET /api/answers': () => answers.summary(),
  'POST /api/answers': async (q, req) => answers.add(await readBody(req)),
  'POST /api/covers': async (q, req) => {
    const body = await readBody(req);
    const { record, usdVnd, ...quote } = await getQuote(body.city, Number(body.payoutVnd));
    return view(store.createPolicy(quote));
  },
};

const coverActions = {
  'POST pay': async (id) => view(await settlement.payPremium(id)),
  'POST replay': async (id) => {
    const { payout, policy } = await settlement.replay(id);
    return { payout: withLinks(payout), cover: view(policy) };
  },
};

function send(req, res, status, type, body, cache) {
  const compress = body.length > 1024 && /gzip/.test(req.headers['accept-encoding'] || '') && !/^(image\/png|font|application\/pdf)/.test(type);
  const payload = compress ? zlib.gzipSync(body) : body;
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': payload.length,
    'Cache-Control': cache,
    Vary: 'Accept-Encoding',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // The browser's PDF viewer shows the deck in a frame of its own, so the page rules stay off that one file.
    ...(type === MIME['.pdf'] ? { 'Content-Disposition': 'inline; filename="MUA-pitch-deck.pdf"' } : {
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'",
    }),
    ...(compress && { 'Content-Encoding': 'gzip' }),
  });
  res.end(req.method === 'HEAD' ? undefined : payload);
}

const sendJson = (req, res, status, value) => send(req, res, status, 'application/json; charset=utf-8', Buffer.from(JSON.stringify(value)), 'no-store');

async function handleApi(req, res, url) {
  if (req.method === 'POST' || url.pathname === '/api/verify') limit(req);
  const route = routes[`${req.method} ${url.pathname}`];
  if (route) return sendJson(req, res, 200, await route(url.searchParams, req));
  const [, id, action] = url.pathname.match(/^\/api\/covers\/([0-9a-f]{10})\/([a-z]+)$/) || [];
  const act = id && coverActions[`${req.method} ${action}`];
  if (!act) throw new HttpError(404, 'Not found.');
  return sendJson(req, res, 200, await act(id));
}

function serveFile(req, res, pathname) {
  const file = path.join(PUBLIC_DIR, path.normalize(PAGES[pathname] || pathname));
  const type = MIME[path.extname(file)];
  if (!type || !file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file)) throw new HttpError(404, 'Not found.');
  const longLived = /\.(woff2|png|svg)$/.test(file);
  send(req, res, 200, type, fs.readFileSync(file), longLived ? 'public, max-age=604800' : 'no-cache');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = URL.parse(req.url, 'http://localhost');
    if (!url) throw new HttpError(400, 'Bad request.');
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') serveFile(req, res, url.pathname);
    else throw new HttpError(405, 'Method not allowed.');
  } catch (err) {
    const known = err instanceof HttpError;
    if (!known) console.error(req.method, req.url, err.message);
    sendJson(req, res, known ? err.status : 503, { error: known ? err.message : 'Solana devnet or the weather service is not answering. Try again in a moment.' });
  }
});

const settle = (reason) => settlement.settleAll()
  .then((r) => { if (r.checked) console.log('settlement', reason, JSON.stringify(r)); })
  .catch((err) => console.error('settlement', reason, err.message));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`MƯA on :${PORT}`);
  warmWeather();
  setInterval(() => requests.clear(), 3_600_000);
  setTimeout(() => {
    chain.warmSolana()?.catch(() => {});
    settle('boot');
    setInterval(() => settle('timer'), SETTLE_EVERY_MS);
  }, 1500);
});

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
