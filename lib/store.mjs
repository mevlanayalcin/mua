import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const FILE = path.join(DATA_DIR, 'covers.json');
const UNPAID_TTL_MS = 24 * 3_600_000;

fs.mkdirSync(DATA_DIR, { recursive: true });

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

const state = { policies: {}, feed: [], demo: { date: '', transfers: 0 }, ...readJson(FILE) };
const save = () => writeJson(FILE, state);

export function createPolicy(data) {
  const now = Date.now();
  for (const p of Object.values(state.policies)) {
    if (!p.paidAt && now - Date.parse(p.createdAt) > UNPAID_TTL_MS) delete state.policies[p.id];
  }
  const id = crypto.randomBytes(5).toString('hex');
  state.policies[id] = { id, createdAt: new Date(now).toISOString(), paidAt: null, payouts: [], ...data };
  save();
  return state.policies[id];
}

export const getPolicy = (id) => state.policies[id] || null;
export const listPolicies = () => Object.values(state.policies);

export function updatePolicy(id, patch) {
  Object.assign(state.policies[id], patch);
  save();
  return state.policies[id];
}

export function addFeed(item) {
  state.feed.unshift({ at: new Date().toISOString(), ...item });
  state.feed.length = Math.min(state.feed.length, 200);
  save();
}

export const getFeed = (limit = 20) => state.feed.slice(0, limit);

export function countDemoTransfer(date) {
  state.demo = { date, transfers: state.demo.date === date ? state.demo.transfers + 1 : 1 };
  save();
  return state.demo.transfers;
}
