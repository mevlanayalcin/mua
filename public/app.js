const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const VI = document.documentElement.lang === 'vi';
const t = (en, vi) => (VI ? vi : en);
const num = (n, digits = 0) => n.toLocaleString(t('en-US', 'vi-VN'), { minimumFractionDigits: digits, maximumFractionDigits: digits });
const vnd = (n) => `${num(n)} ${t('VND', 'đồng')}`;
const usdc = (n) => `${num(n, 2)} USDC`;
const test = (n) => `${num(n, 2)} dUSDC`;
const mm = (n) => `${num(n, 1)} mm`;
const MONTHS = t('Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec', 'T1 T2 T3 T4 T5 T6 T7 T8 T9 T10 T11 T12').split(' ');
const seconds = (ms) => (ms == null ? '' : `${num(ms / 1000, 1)} ${t('s', 'giây')}`);
const EXAMPLE = 'Cô Lan, bánh mì';

function day(iso, year = true) {
  const [y, m, d] = iso.split('-').map(Number);
  return VI ? `${d}/${m}${year ? `/${y}` : ''}` : `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ''}`;
}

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
  if (!res.ok) {
    throw new Error(t(data.error || 'No answer from the server. Try again in a moment.',
      res.status === 429 ? 'Bản demo đã đạt giới hạn. Hãy thử lại sau.' : 'Chưa thực hiện được. Hãy thử lại sau ít phút.'));
  }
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
let shown = 0;

function countTo(value, ms) {
  const run = ++counting;
  const from = shown;
  const start = performance.now();
  const step = (now) => {
    if (run !== counting) return;
    const part = calm || !ms ? 1 : Math.min(1, (now - start) / ms);
    shown = from + (value - from) * (1 - (1 - part) ** 3);
    $('mm').textContent = num(shown, 1);
    if (part < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function gauge({ mode, place, value, what, forecast = 0, replay = false, ms = 700 }) {
  $('machine').classList.toggle('replay', replay);
  $('machine').classList.toggle('over', value >= state.config.thresholdMm);
  $('mode').textContent = mode;
  $('place').textContent = place;
  $('what').textContent = what;
  $('tube-water').style.setProperty('--level', level(value));
  $('tube-water').style.setProperty('--ms', `${ms}ms`);
  $('tube-forecast').style.setProperty('--level', level(Math.max(value, forecast)));
  countTo(value, ms);
  rain.set(value);
}

function showLive() {
  const city = state.board.cities.find((c) => c.slug === state.city);
  gauge({ mode: `Open-Meteo, ${state.board.clock} ${t('in Vietnam', 'giờ Việt Nam')}`, place: city.name, value: city.soFarMm, what: t('so far today', 'từ đầu ngày'), forecast: city.forecast[0].mm });
  $('outlook').replaceChildren(...city.forecast.slice(1).map((f) => h('div', { class: f.mm >= state.board.thresholdMm && 'hot' }, h('span', null, day(f.date, false)), h('b', null, num(f.mm, 1)))));
  $('outlook').dataset.title = t('Forecast, mm', 'Dự báo, mm');
}

/* Tables */
function renderBoard() {
  const { board } = state;
  $('clock').textContent = t(`Updated ${board.clock} in Vietnam.`, `Cập nhật lúc ${board.clock} giờ Việt Nam.`);
  $('bulletin').replaceChildren(...board.cities.map((c) => h('tr', { tabindex: 0, class: c.slug === state.city && 'on', onclick: () => pickCity(c.slug), onkeydown: (e) => e.key === 'Enter' && pickCity(c.slug) },
    h('th', null, c.name),
    h('td', null, h('div', { class: 'sofar' }, h('span', { class: 'num' }, mm(c.soFarMm)), h('span', { class: 'track' }, h('i', { style: `width:${level(c.soFarMm) * 100}%`, class: c.soFarMm >= board.thresholdMm && 'hot' })))),
    h('td', { class: c.forecast[0].mm >= board.thresholdMm ? 'num hot' : 'num' }, mm(c.forecast[0].mm)),
    h('td', { class: c.forecast[1].mm >= board.thresholdMm ? 'num hot' : 'num' }, mm(c.forecast[1].mm)),
    h('td', { class: 'num' }, c.lastTrigger ? `${day(c.lastTrigger.date)}, ${mm(c.lastTrigger.mm)}` : ''))));
}

async function renderPrices() {
  const { city, payout } = state;
  const quotes = await Promise.all(state.config.cities.map((c) => api(`quote?city=${c.slug}&payout=${payout}`)));
  if (city !== state.city || payout !== state.payout) return;
  const chosen = quotes.find((q) => q.city === city);
  const { record } = chosen;
  const { cityName } = chosen;
  const week = `${day(chosen.firstDay, false)} ${t('to', 'đến')} ${day(chosen.lastDay, false)}`;
  $('tiers').replaceChildren(...state.config.payoutTiersVnd.map((tier) => h('button', { type: 'button', 'aria-pressed': String(tier === payout), onclick: () => pickPayout(tier) }, vnd(tier))));
  $('week').textContent = t(`Cover for ${week}`, `Gói ${week}`);
  $('prices').replaceChildren(...quotes.map((q) => h('tr', { tabindex: 0, class: q.city === city && 'on', onclick: () => pickCity(q.city), onkeydown: (e) => e.key === 'Enter' && pickCity(q.city) },
    h('th', null, q.cityName), h('td', { class: 'num' }, String(q.record.averageDays)), h('td', { class: 'num' }, vnd(q.premiumVnd), h('small', null, usdc(q.premiumUsdc))))));

  const top = Math.max(...record.monthly);
  $('chart-title').textContent = t(`Average week in ${cityName}, by month`, `Giá trung bình một tuần ở ${cityName}, theo tháng`);
  $('months').replaceChildren(...record.monthly.map((v, m) => h('div', { class: m === Number(chosen.firstDay.slice(5, 7)) - 1 && 'now' },
    h('b', null, String(Math.round(v / 1000))), h('i', { style: `height:${(v / top) * 150}px` }), h('span', null, MONTHS[m]))));

  $('rate').textContent = `, ${vnd(chosen.usdVnd)}`;
  $('offer').textContent = t(
    `${vnd(chosen.premiumVnd)} (${usdc(chosen.premiumUsdc)}) covers ${cityName} from ${week}. Each day that reaches 20 mm pays ${vnd(payout)} (${usdc(chosen.payoutUsdc)}).`,
    `${vnd(chosen.premiumVnd)} (${usdc(chosen.premiumUsdc)}) cho gói ở ${cityName} từ ${week}. Mỗi ngày đạt 20 mm được trả ${vnd(payout)} (${usdc(chosen.payoutUsdc)}).`,
  );
  const { lightestYear: low, heaviestYear: high, worstFortnight: worst } = record;
  $('pool').textContent = t(
    `A market or a sponsor could cover 100 vendors in ${cityName} from ${week} for ${vnd(chosen.premiumVnd * 100)}. At these prices, a full year in ${cityName} since 2017 would have paid out between ${low.ratio}% (${low.year}) and ${high.ratio}% (${high.year}) of what it collected. In the two weeks from ${day(worst.from)}, ${worst.days} days would have paid.`,
    `Một khu chợ hoặc nhà tài trợ có thể mua gói cho 100 người bán ở ${cityName} từ ${week} với giá ${vnd(chosen.premiumVnd * 100)}. Nếu áp dụng mức giá này, mỗi năm trọn vẹn từ 2017 ở ${cityName} lẽ ra đã chi ra từ ${low.ratio}% (${low.year}) đến ${high.ratio}% (${high.year}) số phí thu vào. Trong hai tuần kể từ ngày ${day(worst.from)}, lẽ ra có ${worst.days} ngày phải chi trả.`,
  );
  if (payout === state.config.defaultPayoutVnd) {
    const hcmc = quotes.find((q) => q.city === 'hcmc');
    const yearly = hcmc.record.yearVnd / hcmc.usdVnd;
    const onePercent = num(Math.round(yearly * 4) * 1000);
    $('market').textContent = t(
      `. A driver covered all year at ${vnd(payout)} a rain day would pay about ${num(yearly)} USDC, so every 1% who join is about ${onePercent} USDC of premium a year. A fifth of that is margin before costs.`,
      `. Một tài xế mua gói cả năm với mức ${vnd(payout)} mỗi ngày mưa sẽ trả khoảng ${num(yearly)} USDC, nên cứ 1% tham gia là khoảng ${onePercent} USDC tiền phí mỗi năm. Một phần năm số đó là biên lợi nhuận trước chi phí.`,
    );
  }
}

async function renderReceipts() {
  const { items, lastSettlement } = await api('receipts?limit=10');
  const names = t({ premium: 'Premium', replay: 'Replayed payout', payout: 'Payout' }, { premium: 'Đóng phí', replay: 'Chi trả mô phỏng', payout: 'Chi trả' });
  $('ledger').replaceChildren(...(items.length ? items.map((r) => h('tr', { class: r.type },
    h('td', null, names[r.type]), h('td', null, r.cityName), h('td', { class: 'num' }, r.rainDate ? `${day(r.rainDate)}, ${mm(r.rainMm)}` : ''),
    h('td', { class: 'num' }, `${r.type === 'premium' ? '−' : '+'}${test(r.amountUsdc)}`), h('td', { class: 'num' }, seconds(r.confirmMs)),
    h('td', null, h('a', { href: r.explorerUrl, target: '_blank', rel: 'noreferrer' }, short(r.tx))))) : [h('tr', null, h('td', { colspan: 6 }, t('No transfers yet. Watch a payout land to make the first one.', 'Chưa có giao dịch nào. Hãy bấm xem một lần chi trả để tạo giao dịch đầu tiên.')))]));
  $('settlement').textContent = lastSettlement
    ? t(`Last settlement check: rain up to ${day(lastSettlement.finalDay)}, ${lastSettlement.checked} covers due, ${lastSettlement.paid} payouts sent.`,
      `Lần kiểm tra gần nhất: mưa đến hết ngày ${day(lastSettlement.finalDay)}, ${lastSettlement.checked} gói đến hạn, ${lastSettlement.paid} lần chi trả.`)
    : '';
}

/* Receipts on paper */
const row = (label, value, extra) => h('div', { class: 'row' }, h('span', null, label), h('b', null, value), extra && h('em', null, extra));
const link = (url, tx) => h('a', { href: url, target: '_blank', rel: 'noreferrer' }, `${short(tx)} ${t('on Explorer', 'trên Explorer')}`);

async function print(paper, ...lines) {
  for (const line of lines) {
    paper.append(h('div', { class: 'line' }, line));
    await sleep(110);
  }
}

function openPaper(paper, cover, vendor) {
  paper.hidden = false;
  paper.classList.remove('blank');
  paper.replaceChildren(h('div', { class: 'head' }, h('b', null, 'MƯA'), h('span', null, `${t('Cover', 'Gói')} ${cover.id.slice(0, 6).toUpperCase()}`)));
  return print(paper, row(t('Vendor', 'Người bán'), vendor, cover.cityName));
}

const printPremium = (paper, cover) => print(paper, row(t('Premium', 'Phí'), `−${test(cover.premiumUsdc)}`, link(cover.premiumUrl, cover.premiumTx)), row(t('Covers', 'Hiệu lực'), `${day(cover.firstDay, false)} ${t('to', 'đến')} ${day(cover.lastDay)}`));

async function printPayout(paper, payout) {
  paper.querySelector('.stamp')?.remove();
  await print(paper, row(t('Replay', 'Mô phỏng'), `${mm(payout.rainMm)} ${t('of rain', 'mưa')}`, `${t('from', 'ngày')} ${day(payout.rainDate)}`), h('div', { class: 'row total' }, h('span', null, t('Payout', 'Chi trả')), h('b', null, `+${test(payout.amountUsdc)}`), h('em', null, `${vnd(payout.amountVnd)}`)),
    h('p', { class: 'proof' }, t(`Confirmed on Solana devnet in ${seconds(payout.confirmMs)}. `, `Solana devnet xác nhận trong ${seconds(payout.confirmMs)}. `), link(payout.explorerUrl, payout.tx)));
  paper.append(h('div', { class: 'stamp', role: 'img', 'aria-label': t('Paid out', 'Đã chi tiền') }, 'ĐÃ CHI TIỀN'));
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
    await openPaper(paper, cover, EXAMPLE);
    await printPremium(paper, await api(`covers/${cover.id}/pay`, {}));
    const { payout } = await api(`covers/${cover.id}/replay`, {});
    gauge({ mode: t('Replay of a past day', 'Mô phỏng một ngày đã qua'), place: cover.cityName, value: payout.rainMm, what: `${t('fell on', 'mưa ngày')} ${day(payout.rainDate)}`, replay: true, ms: 1100 });
    await sleep(1150);
    await printPayout(paper, payout);
    $('run').textContent = t('Watch another', 'Xem lần nữa');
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
    ? act(t('Replay a past rain day', 'Mô phỏng một ngày mưa đã qua'), async () => { const r = await api(`covers/${cover.id}/replay`, {}); await printPayout(paper, r.payout); renderActions(r.cover); })
    : act(`${t('Pay', 'Đóng')} ${test(cover.premiumUsdc)}`, async () => { const paid = await api(`covers/${cover.id}/pay`, {}); await printPremium(paper, paid); renderActions(paid); });
  $('actions').replaceChildren(next, h('p', { class: 'note' }, cover.paidAt
    ? t('This sends a past rain day, marked as a replay.', 'Nút này chi trả cho một ngày mưa đã qua và ghi rõ là mô phỏng.')
    : t('The demo wallet pays. You do not need one.', 'Ví demo sẽ đóng phí. Bạn không cần ví.')));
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
  $('payout').replaceChildren(...state.config.payoutTiersVnd.map((tier) => h('option', { value: tier, selected: tier === state.payout }, vnd(tier))));
  await Promise.allSettled([loadBoard(), renderPrices(), renderReceipts()]);
  setInterval(() => { if (!document.hidden) loadBoard().catch(() => {}); }, 5 * 60_000);
}

start().catch(() => { $('mode').textContent = t('The gauge is not answering. Reload in a moment.', 'Chưa đọc được số liệu mưa. Hãy tải lại trang sau ít phút.'); });
