import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mua-answers-'));
const { createAnswers } = await import('../lib/answers.mjs');

const file = path.join(process.env.DATA_DIR, 'answers.json');
const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const open = () => Date.parse('2027-01-05T09:00:00+07:00');
const vendor = { role: 'vendor', loss: 'over_half', pay: '20000', rail: 'bank' };

test('an answer is saved as its four choices, the hour and nothing else', () => {
  const answers = createAnswers({ file, now: open });
  assert.deepEqual(answers.add({ ...vendor, proxy: true, note: 'Cô Lan, 0900000000', name: 'Lan', phone: '0900000000' }), { ok: true });
  assert.deepEqual(saved(), [{ at: '2027-01-05T02', ...vendor, proxy: true }]);
});

test('every question needs one of its own choices', () => {
  const answers = createAnswers({ file, now: open });
  assert.throws(() => answers.add({ ...vendor, pay: '30000' }), { status: 400 });
  assert.throws(() => answers.add({ role: 'vendor' }), { status: 400 });
  assert.throws(() => answers.add({ ...vendor, role: ['vendor'] }), { status: 400 });
  assert.throws(() => answers.add({ ...vendor, rail: 'Cô Lan 0900000000' }), { status: 400 });
  assert.equal(saved().length, 1);
});

test('an answer counts as the person’s own unless the box is ticked', () => {
  const answers = createAnswers({ file, now: open });
  answers.add({ ...vendor, role: 'driver' });
  answers.add({ ...vendor, role: 'driver', proxy: 'yes' });
  assert.deepEqual(saved().slice(1).map((a) => a.proxy), [false, false]);
});

test('the summary counts own and relayed answers apart', () => {
  const { own, proxy, ...rest } = createAnswers({ file, now: open }).summary();
  assert.deepEqual(rest, { open: true, closes: '2027-01-12', total: 3 });
  assert.equal(own.total, 2);
  assert.equal(own.role.driver, 2);
  assert.equal(proxy.total, 1);
  assert.deepEqual(proxy.pay, { 0: 0, 20000: 1, 40000: 0, 80000: 0, more: 0 });
});

test('the survey takes answers through 12 January in Vietnam and none after', () => {
  const lastMinute = createAnswers({ file, now: () => Date.parse('2027-01-12T23:59:00+07:00') });
  assert.deepEqual(lastMinute.add(vendor), { ok: true });
  const closed = createAnswers({ file, now: () => Date.parse('2027-01-13T00:00:00+07:00') });
  assert.throws(() => closed.add(vendor), { status: 410 });
  assert.equal(closed.summary().open, false);
  assert.equal(closed.summary().total, 4);
});
