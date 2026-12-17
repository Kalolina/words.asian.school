/**
 * Thai translation pipeline powered by a local typhoon-translate1.5-4b
 * (llama.cpp OpenAI-compatible server).
 *
 *   node scripts/translate-thai.mjs translate   # fill missing words
 *   node scripts/translate-thai.mjs verify      # re-check + fix existing entries
 *   node scripts/translate-thai.mjs all         # translate then verify
 *
 * Env:
 *   LLM_URL   OpenAI-compatible chat endpoint (default http://127.0.0.1:8787/v1/chat/completions)
 *   CONCURRENCY  parallel requests (default 6)
 */
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LLM_URL = process.env.LLM_URL || 'http://127.0.0.1:8787/v1/chat/completions';
// LM Studio llama-server backends require a bearer key; plain servers don't.
const LLM_API_KEY = process.env.LLM_API_KEY || '';
const CONCURRENCY = Number(process.env.CONCURRENCY) || 6;

const WORDS = new URL('../src/data/words-levels.txt', import.meta.url);
const THAI = new URL('../src/data/thai.json', import.meta.url);

// ---------- helpers ----------

const words = [];
for (const line of readFileSync(WORDS, 'utf8').split('\n').filter(Boolean)) {
  const [level, word, emoji, hint] = line.split('|').map((s) => s.trim());
  words.push({ level: Number(level), word, emoji, hint });
}

let thai = {};
try {
  thai = JSON.parse(readFileSync(THAI, 'utf8'));
} catch {
  thai = {};
}

async function chat(prompt, { maxTokens = 100 } = {}) {
  const res = await fetch(LLM_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(LLM_API_KEY ? { Authorization: `Bearer ${LLM_API_KEY}` } : {}),
    },
    body: JSON.stringify({
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.1,
      max_tokens: maxTokens,
    }),
  });
  if (!res.ok) throw new Error(`LLM ${res.status}`);
  const body = await res.json();
  return body.choices?.[0]?.message?.content?.trim() ?? '';
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function save() {
  const sorted = {};
  for (const key of Object.keys(thai).sort()) sorted[key] = thai[key];
  writeFileSync(THAI, JSON.stringify(sorted, null, 2) + '\n');
}

// ---------- translate: fill missing ----------

const TRANSLATE_PROMPT = (w) => `Translate this English vocabulary into Thai for young children learning English.

English word: ${w.word}
Meaning in English: ${w.hint}

Reply with exactly two lines:
Line 1: the Thai word (Thai script only)
Line 2: a short Thai definition for children (Thai script only)`;

async function translateOne(entry) {
  const text = await chat(TRANSLATE_PROMPT(entry));
  const lines = text.split('\n').map((l) => l.replace(/^[-*\d.\s"']+/, '').trim()).filter(Boolean);
  if (lines.length < 2) throw new Error(`bad output: ${text.slice(0, 80)}`);
  return { word: lines[0], desc: lines.slice(1).join(' ') };
}

// ---------- verify: check + fix existing ----------

const VERIFY_PROMPT = (entry, cur) => `Check this Thai translation of an English word for young children.

English word: ${entry.word}
Meaning in English: ${entry.hint}
Thai word: ${cur.word}
Thai definition: ${cur.desc}

Is the Thai word and definition correct and natural for children?
If correct, reply exactly: OK
If something is wrong, reply exactly: FIX|correct Thai word|correct Thai definition
Use Thai script only in your answer.`;

async function verifyOne(entry) {
  const cur = thai[entry.word];
  const text = await chat(VERIFY_PROMPT(entry, cur));
  if (/^OK\b/i.test(text)) return { word: entry.word, status: 'ok' };
  const m = text.match(/FIX\|([^|]+)\|([\s\S]+)/i);
  if (m) {
    const word = m[1].trim();
    const desc = m[2].trim();
    const changed = word !== cur.word || desc !== cur.desc;
    thai[entry.word] = { word, desc };
    return { word: entry.word, status: changed ? 'fixed' : 'ok', from: cur, to: { word, desc } };
  }
  return { word: entry.word, status: 'unparseable', raw: text.slice(0, 120) };
}

// ---------- main ----------

const mode = process.argv[2] || 'all';
let summary;

if (mode === 'translate' || mode === 'all') {
  const missing = words.filter((w) => !thai[w.word]?.word || !thai[w.word]?.desc);
  console.log(`translating ${missing.length} missing words…`);
  copyFileSync(THAI, new URL('./thai.json.bak', import.meta.url));
  const results = await mapLimit(missing, CONCURRENCY, async (w) => {
    try {
      const r = await translateOne(w);
      console.log(`  ${w.word} -> ${r.word}`);
      return { key: w.word, thaiWord: r.word, desc: r.desc };
    } catch (err) {
      console.error(`  ${w.word}: FAILED (${err.message})`);
      return null;
    }
  });
  for (const r of results) {
    if (r) thai[r.key] = { word: r.thaiWord, desc: r.desc };
  }
  save();
  summary = { translated: results.filter(Boolean).length, failed: results.filter((r) => !r).length };
}

if (mode === 'verify' || mode === 'all') {
  const entries = words.filter((w) => thai[w.word]);
  console.log(`verifying ${entries.length} existing translations…`);
  const results = await mapLimit(entries, CONCURRENCY, async (entry) => {
    try {
      const r = await verifyOne(entry);
      if (r.status !== 'ok') console.log(`  ${entry.word}: ${r.status} ${JSON.stringify(r.to ?? r.raw ?? '')}`);
      return r;
    } catch (err) {
      console.error(`  ${entry.word}: ERROR (${err.message})`);
      return { word: entry.word, status: 'error' };
    }
  });
  save();
  const counts = results.reduce((acc, r) => ((acc[r.status] = (acc[r.status] || 0) + 1), acc), {});
  summary = { ...summary, ...counts };
}

console.log('\nsummary:', JSON.stringify(summary));