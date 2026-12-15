import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(__dirname, '..', 'data', 'activities.json');

const ID_RE = /^[0-9a-f]{32}$/;

let cache = null;

function validate(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('activities.json must contain a non-empty array');
  }
  const seen = new Set();
  for (const activity of raw) {
    const { id, title, template, rounds } = activity ?? {};
    if (!id || !ID_RE.test(id)) {
      throw new Error(`Activity "${id}" must have a 32-char hex id`);
    }
    if (seen.has(id)) throw new Error(`Duplicate activity id: ${id}`);
    seen.add(id);
    if (!title || !template) {
      throw new Error(`Activity ${id} needs title and template`);
    }
    if (!Array.isArray(rounds) || rounds.length === 0) {
      throw new Error(`Activity ${id} needs at least one round`);
    }
    for (const round of rounds) {
      if (!round.word || !/^[a-z]+$/.test(round.word)) {
        throw new Error(`Activity ${id} has an invalid round: ${JSON.stringify(round)}`);
      }
    }
  }
  return raw;
}

export function loadActivities() {
  const raw = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
  cache = validate(raw);
  return cache;
}

function all() {
  if (!cache) loadActivities();
  return cache;
}

export function getActivities() {
  return all().map((a) => ({ ...a, roundCount: a.rounds.length }));
}

export function getActivityById(id) {
  return all().find((a) => a.id === id) ?? null;
}