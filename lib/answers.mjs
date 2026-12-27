// Four questions for vendors and riders. Only the choices are stored: there is no free text, so nothing can name a person.
import path from 'node:path';
import { HttpError } from './errors.mjs';
import { DATA_DIR, readJson, writeJson } from './store.mjs';

export const QUESTIONS = {
  role: ['vendor', 'trader', 'driver', 'outdoor', 'none'],
  loss: ['same', 'under_half', 'over_half', 'nothing', 'unknown'],
  pay: ['0', '20000', '40000', '80000', 'more'],
  rail: ['bank', 'ewallet', 'union', 'usdc', 'other'],
};
export const CLOSES = '2027-01-12';
const CLOSES_AT = Date.parse(`${CLOSES}T23:59:59+07:00`);
const MAX_ANSWERS = 5000;

export function createAnswers({ file = path.join(DATA_DIR, 'answers.json'), now = Date.now } = {}) {
  const answers = readJson(file) || [];
  const isOpen = () => now() <= CLOSES_AT;

  function add(body) {
    if (!isOpen()) throw new HttpError(410, `The survey closed on ${CLOSES}.`);
    if (answers.length >= MAX_ANSWERS) throw new HttpError(503, 'The survey is full.');
    const answer = { at: new Date(now()).toISOString().slice(0, 13) };
    for (const [question, options] of Object.entries(QUESTIONS)) {
      if (!options.includes(body[question])) throw new HttpError(400, `Pick one answer for "${question}".`);
      answer[question] = body[question];
    }
    answer.proxy = body.proxy === true;
    answers.push(answer);
    writeJson(file, answers);
    return { ok: true };
  }

  // Anyone can answer and nothing checks who they are, so these counts are unverified.
  function summary() {
    const tally = (group) => Object.fromEntries(Object.entries(QUESTIONS).map(([question, options]) => [
      question, Object.fromEntries(options.map((option) => [option, group.filter((a) => a[question] === option).length])),
    ]));
    const own = answers.filter((a) => !a.proxy);
    const proxy = answers.filter((a) => a.proxy);
    return { open: isOpen(), closes: CLOSES, total: answers.length, own: { total: own.length, ...tally(own) }, proxy: { total: proxy.length, ...tally(proxy) } };
  }

  return { add, summary };
}
