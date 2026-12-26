const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const number = new Intl.NumberFormat('en-US');
const vnd = (n) => `${number.format(Math.round(n))} VND`;
const test = (n) => `${n.toFixed(2)} dUSDC`;
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const day = (iso, year = true) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}${year ? ` ${iso.slice(0, 4)}` : ''}`;
const seconds = (ms) => (ms == null ? '' : `${(ms / 1000).toFixed(1)} s`);
const short = (tx) => `${tx.slice(0, 4)}…${tx.slice(-4)}`;
const sleep = (ms) => new Promise((r) => { setTimeout(r, calm ? 0 : ms); });
const state = { config: null, board: null, city: 'danang', payout: 100000, busy: false };

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

async function api(path, body) {
  const res = await fetch(`/api/${path}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No answer from the server. Try again in a moment.');
  return data;
}

/* Rain on the page follows the gauge. */
const rain = (() => {
  const canvas = $('rain');
  const ctx = canvas.getContext('2d');
  let drops = [];
  let target = 14;
  const fresh = (top) => ({ x: Math.random() * (innerWidth + 200), y: top ? -40 : Math.random() * innerHeight, v: 9 + Math.random() * 9, l: 12 + Math.random() * 20, a: 0.08 + Math.random() * 0.2 });
  function fit() {
    const [w, h] = [innerWidth, innerHeight].map((n) => Math.round(n * devicePixelRatio));
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  }
  function frame() {
    if (drops.length < target) drops.push(fresh(true));
    fit();
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    drops = drops.filter((d) => {
      ctx.strokeStyle = `rgba(140, 220, 226, ${d.a})`;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - d.l * 0.2, d.y + d.l);
      ctx.stroke();
      d.y += d.v;
      d.x -= d.v * 0.2;
      if (d.y < innerHeight) return true;
      if (drops.length > target) return false;
      return Object.assign(d, fresh(true));
    });
    requestAnimationFrame(frame);
  }
  if (!calm) frame();
  return { set: (mm) => { target = Math.round(14 + Math.min(mm, 40) * 7); } };
})();

/* Gauge */
const GAUGE_MAX = 40;
const level = (mm) => Math.min(1, Math.max(0, mm / GAUGE_MAX));
let counting = 0;

function countTo(value, ms) {
  const run = ++counting;
  const from = Number($('mm').textContent);
  const start = performance.now();
  const step = (now) => {
    if (run !== counting) return;
    const t = calm || !ms ? 1 : Math.min(1, (now - start) / ms);
    $('mm').textContent = (from + (value - from) * (1 - (1 - t) ** 3)).toFixed(1);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function gauge({ mode, place, mm, what, forecastMm = 0, replay = false, ms = 700 }) {
  $('machine').classList.toggle('replay', replay);
  $('machine').classList.toggle('over', mm >= state.config.thresholdMm);
  $('mode').textContent = mode;
  $('place').textContent = place;
  $('what').textContent = what;
  $('tube-water').style.setProperty('--level', level(mm));
  $('tube-water').style.setProperty('--ms', `${ms}ms`);
  $('tube-forecast').style.setProperty('--level', level(Math.max(mm, forecastMm)));
  countTo(mm, ms);
  rain.set(mm);
}

function showLive() {
  const city = state.board.cities.find((c) => c.slug === state.city);
  gauge({ mode: `Open-Meteo, ${state.board.clock} in Vietnam`, place: city.name, mm: city.soFarMm, what: 'so far today', forecastMm: city.forecast[0].mm });
  $('outlook').replaceChildren(...city.forecast.slice(1).map((f) => h('div', { class: f.mm >= state.board.thresholdMm && 'hot' }, h('span', null, day(f.date, false)), h('b', null, f.mm.toFixed(1)))));
  $('outlook').dataset.title = 'Forecast, mm';
}

/* Tables */
function renderBoard() {
  const { board } = state;
  $('clock').textContent = `Updated ${board.clock} in Vietnam.`;
  $('bulletin').replaceChildren(...board.cities.map((c) => h('tr', { tabindex: 0, class: c.slug === state.city && 'on', onclick: () => pickCity(c.slug), onkeydown: (e) => e.key === 'Enter' && pickCity(c.slug) },
    h('th', null, c.name),
    h('td', null, h('div', { class: 'sofar' }, h('span', { class: 'num' }, `${c.soFarMm.toFixed(1)} mm`), h('span', { class: 'track' }, h('i', { style: `width:${level(c.soFarMm) * 100}%`, class: c.soFarMm >= board.thresholdMm && 'hot' })))),
    h('td', { class: c.forecast[0].mm >= board.thresholdMm ? 'num hot' : 'num' }, `${c.forecast[0].mm.toFixed(1)} mm`),
    h('td', { class: c.forecast[1].mm >= board.thresholdMm ? 'num hot' : 'num' }, `${c.forecast[1].mm.toFixed(1)} mm`),
    h('td', { class: 'num' }, c.lastTrigger ? `${day(c.lastTrigger.date)}, ${c.lastTrigger.mm.toFixed(1)} mm` : ''))));
}

async function renderPrices() {
  const { city, payout } = state;
  const quotes = await Promise.all(state.config.cities.map((c) => api(`quote?city=${c.slug}&payout=${payout}`)));
  if (city !== state.city || payout !== state.payout) return;
  const chosen = quotes.find((q) => q.city === city);
  const { record } = chosen;
  const week = `${day(chosen.firstDay, false)} to ${day(chosen.lastDay, false)}`;
  $('tiers').replaceChildren(...state.config.payoutTiersVnd.map((t) => h('button', { type: 'button', 'aria-pressed': String(t === payout), onclick: () => pickPayout(t) }, vnd(t))));
  $('week').textContent = `Cover for ${week}`;
  $('prices').replaceChildren(...quotes.map((q) => h('tr', { tabindex: 0, class: q.city === city && 'on', onclick: () => pickCity(q.city), onkeydown: (e) => e.key === 'Enter' && pickCity(q.city) },
    h('th', null, q.cityName), h('td', { class: 'num' }, String(q.record.averageDays)), h('td', { class: 'num' }, vnd(q.premiumVnd), h('small', null, `${q.premiumUsdc.toFixed(2)} USDC`)))));

  const top = Math.max(...record.monthly);
  $('chart-title').textContent = `Average week in ${chosen.cityName}, by month`;
  $('months').replaceChildren(...record.monthly.map((v, m) => h('div', { class: m === Number(chosen.firstDay.slice(5, 7)) - 1 && 'now' },
    h('b', null, String(Math.round(v / 1000))), h('i', { style: `height:${(v / top) * 150}px` }), h('span', null, MONTHS[m]))));

  $('rate').textContent = `, ${number.format(Math.round(chosen.usdVnd))} VND`;
  $('offer').textContent = `${vnd(chosen.premiumVnd)} (${chosen.premiumUsdc.toFixed(2)} USDC) covers ${chosen.cityName} from ${week}. Each day that reaches 20 mm pays ${vnd(payout)} (${chosen.payoutUsdc.toFixed(2)} USDC).`;
  $('pool').textContent = `A market or a sponsor could cover 100 vendors in ${chosen.cityName} from ${week} for ${vnd(chosen.premiumVnd * 100)}. At these prices, a full year in ${chosen.cityName} since 2017 would have paid out between ${record.lightestYear.ratio}% (${record.lightestYear.year}) and ${record.heaviestYear.ratio}% (${record.heaviestYear.year}) of what it collected. In the two weeks from ${day(record.worstFortnight.from)}, ${record.worstFortnight.days} days would have paid.`;
  if (payout === state.config.defaultPayoutVnd) {
    const hcmc = quotes.find((q) => q.city === 'hcmc');
    const yearly = hcmc.record.yearVnd / hcmc.usdVnd;
    $('market').textContent = `. A driver covered all year would pay about ${Math.round(yearly)} USDC, so every 1% who join is about ${number.format(Math.round(yearly * 4))},000 USDC of premium a year. A fifth of that is margin before costs.`;
  }
}

async function renderReceipts() {
  const { items, lastSettlement } = await api('receipts?limit=10');
  const names = { premium: 'Premium', replay: 'Replayed payout', payout: 'Payout' };
  $('ledger').replaceChildren(...(items.length ? items.map((r) => h('tr', { class: r.type },
    h('td', null, names[r.type]), h('td', null, r.cityName), h('td', { class: 'num' }, r.rainDate ? `${day(r.rainDate)}, ${r.rainMm.toFixed(1)} mm` : ''),
    h('td', { class: 'num' }, `${r.type === 'premium' ? '−' : '+'}${test(r.amountUsdc)}`), h('td', { class: 'num' }, seconds(r.confirmMs)),
    h('td', null, h('a', { href: r.explorerUrl, target: '_blank', rel: 'noreferrer' }, short(r.tx))))) : [h('tr', null, h('td', { colspan: 6 }, 'No transfers yet. Watch a payout land to make the first one.'))]));
  $('settlement').textContent = lastSettlement
    ? `Last settlement check: rain up to ${day(lastSettlement.finalDay)}, ${lastSettlement.checked} covers due, ${lastSettlement.paid} payouts sent.`
    : '';
}

/* Receipts on paper */
const row = (label, value, extra) => h('div', { class: 'row' }, h('span', null, label), h('b', null, value), extra && h('em', null, extra));
const link = (url, tx) => h('a', { href: url, target: '_blank', rel: 'noreferrer' }, `${short(tx)} on Solscan`);

async function print(paper, ...lines) {
  for (const line of lines) {
    paper.append(h('div', { class: 'line' }, line));
    await sleep(110);
  }
}

function openPaper(paper, cover, vendor) {
  paper.hidden = false;
  paper.classList.remove('blank');
  paper.replaceChildren(h('div', { class: 'head' }, h('b', null, 'MƯA'), h('span', null, `Cover ${cover.id.slice(0, 6).toUpperCase()}`)));
  return print(paper, row('Vendor', vendor, cover.cityName));
}

const printPremium = (paper, cover) => print(paper, row('Premium', `−${test(cover.premiumUsdc)}`, link(cover.premiumUrl, cover.premiumTx)), row('Covers', `${day(cover.firstDay, false)} to ${day(cover.lastDay)}`));

async function printPayout(paper, payout) {
  paper.querySelector('.stamp')?.remove();
  await print(paper, row('Replay', `${payout.rainMm.toFixed(1)} mm of rain`, `from ${day(payout.rainDate)}`), h('div', { class: 'row total' }, h('span', null, 'Payout'), h('b', null, `+${test(payout.amountUsdc)}`), h('em', null, `${vnd(payout.amountVnd)}`)),
    h('p', { class: 'proof' }, `Confirmed on Solana devnet in ${seconds(payout.confirmMs)}. `, link(payout.explorerUrl, payout.tx)));
  paper.append(h('div', { class: 'stamp', role: 'img', 'aria-label': 'Paid out' }, 'ĐÃ CHI TIỀN'));
}

const printError = (paper, err) => { paper.hidden = false; paper.classList.remove('blank'); paper.append(h('p', { class: 'line error', role: 'alert' }, err.message)); };

async function exclusive(button, work) {
  if (state.busy) return;
  state.busy = true;
  button.disabled = true;
  try {
    await work();
  } finally {
    state.busy = false;
    button.disabled = false;
    renderReceipts().catch(() => {});
  }
}

const watchPayout = () => exclusive($('run'), async () => {
  const paper = $('hero-paper');
  if (innerWidth < 960) $('machine').scrollIntoView({ behavior: 'smooth', block: 'start' });
  paper.replaceChildren();
  try {
    const cover = await api('covers', { city: 'danang', payoutVnd: state.config.defaultPayoutVnd });
    await openPaper(paper, cover, 'Cô Lan, bánh mì');
    await printPremium(paper, await api(`covers/${cover.id}/pay`, {}));
    const { payout } = await api(`covers/${cover.id}/replay`, {});
    gauge({ mode: 'Replay of a past day', place: cover.cityName, mm: payout.rainMm, what: `fell on ${day(payout.rainDate)}`, replay: true, ms: 1100 });
    await sleep(1150);
    await printPayout(paper, payout);
    $('run').textContent = 'Watch another';
  } catch (err) {
    printError(paper, err);
  }
});

function renderActions(cover) {
  const paper = $('form-paper');
  const act = (label, work) => {
    const button = h('button', { class: 'cta', type: 'button' }, label);
    button.onclick = () => exclusive(button, async () => { try { await work(); } catch (err) { printError(paper, err); } });
    return button;
  };
  const next = cover.paidAt
    ? act('Replay a past rain day', async () => { const r = await api(`covers/${cover.id}/replay`, {}); await printPayout(paper, r.payout); renderActions(r.cover); })
    : act(`Pay ${test(cover.premiumUsdc)}`, async () => { const paid = await api(`covers/${cover.id}/pay`, {}); await printPremium(paper, paid); renderActions(paid); });
  $('actions').replaceChildren(next, h('p', { class: 'note' }, cover.paidAt
    ? 'This sends a past rain day, marked as a replay.'
    : 'The demo wallet pays. You do not need one.'));
}

/* Choices */
function pickCity(slug) {
  state.city = slug;
  $('city').value = slug;
  renderBoard();
  showLive();
  renderPrices().catch(() => {});
}

function pickPayout(value) {
  state.payout = value;
  $('payout').value = value;
  renderPrices().catch(() => {});
}

async function loadBoard() {
  state.board = await api('board');
  renderBoard();
  if (!$('machine').classList.contains('replay')) showLive();
  if (state.board.stale) setTimeout(() => loadBoard().catch(() => {}), 4000);
}

async function start() {
  $('run').onclick = watchPayout;
  $('form').onsubmit = (e) => {
    e.preventDefault();
    exclusive(e.submitter || $('form').querySelector('button'), async () => {
      try {
        const cover = await api('covers', { city: state.city, payoutVnd: state.payout });
        await openPaper($('form-paper'), cover, $('vendor').value.trim());
        renderActions(cover);
      } catch (err) {
        printError($('form-paper'), err);
      }
    });
  };
  $('city').onchange = (e) => pickCity(e.target.value);
  $('payout').onchange = (e) => pickPayout(Number(e.target.value));

  state.config = await api('config');
  $('city').replaceChildren(...state.config.cities.map((c) => h('option', { value: c.slug }, c.name)));
  $('payout').replaceChildren(...state.config.payoutTiersVnd.map((t) => h('option', { value: t, selected: t === state.payout }, vnd(t))));
  await Promise.allSettled([loadBoard(), renderPrices(), renderReceipts()]);
  setInterval(() => { if (!document.hidden) loadBoard().catch(() => {}); }, 5 * 60_000);
}

start().catch(() => { $('mode').textContent = 'The gauge is not answering. Reload in a moment.'; });
