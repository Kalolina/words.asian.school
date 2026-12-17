/**
 * Builds src/data/activities.json from src/data/words-levels.txt.
 *
 * Source line format:  level|word|emoji|hint[|image]
 *   - level: 1..6, where level N must contain words of exactly N+2 letters
 *   - image: optional path (e.g. /img/foo.svg) for words whose emoji is a
 *     poor match; the frontend renders the image instead of the emoji.
 *
 * Usage: node scripts/generate-activities.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SOURCE = new URL('../src/data/words-levels.txt', import.meta.url);
const THAI = new URL('../src/data/thai.json', import.meta.url);
const TARGET = new URL('../src/data/activities.json', import.meta.url);
const ACTIVITY_ID = '570b725764f241b1b24d56bbb1d3e9a9';

// Optional Thai translations: { word: { word, desc } }. Words not present
// simply ship without Thai and the game hides the Thai button for them.
let thaiMap = {};
try {
  thaiMap = JSON.parse(readFileSync(THAI, 'utf8'));
} catch {
  console.warn('no thai.json found - continuing without Thai');
}
let thaiCount = 0;

const lines = readFileSync(SOURCE, 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter(Boolean);

const byLevel = new Map([[1, []], [2, []], [3, []], [4, []], [5, []], [6, []]]);
const errors = [];
const seen = new Map();

lines.forEach((line, i) => {
  const parts = line.split('|');
  if (parts.length !== 4 && parts.length !== 5) {
    errors.push(`line ${i + 1}: expected 4 or 5 fields, got ${parts.length}`);
    return;
  }
  const [levelStr, word, emoji, hint, image] = parts.map((p) => p.trim());
  const level = Number(levelStr);
  const at = `line ${i + 1} ("${word}")`;

  if (!Number.isInteger(level) || level < 1 || level > 6) {
    errors.push(`${at}: level must be 1-6`);
    return;
  }
  if (!/^[a-z]+$/.test(word)) {
    errors.push(`${at}: word must be lowercase a-z only`);
    return;
  }
  if (word.length !== level + 2) {
    errors.push(`${at}: level ${level} needs exactly ${level + 2} letters, got ${word.length}`);
    return;
  }
  if (!emoji) {
    errors.push(`${at}: missing emoji`);
    return;
  }
  if (!hint || hint.length < 8) {
    errors.push(`${at}: hint too short`);
    return;
  }
  if (seen.has(word)) {
    errors.push(`${at}: duplicate of ${seen.get(word)}`);
    return;
  }
  seen.set(word, at);
  byLevel.get(level).push({ word, emoji, hint, level, image: image || null });
});

const rounds = [1, 2, 3, 4, 5, 6].flatMap((l) =>
  byLevel.get(l).sort((a, b) => a.word.localeCompare(b.word))
);

const counts = [1, 2, 3, 4, 5, 6].map((l) => `L${l}:${byLevel.get(l).length}`).join(' ');

for (const level of [1, 2, 3, 4, 5, 6]) {
  if (byLevel.get(level).length !== 100) {
    errors.push(`level ${level} must have exactly 100 words, has ${byLevel.get(level).length}`);
  }
}

if (errors.length) {
  console.error(`❌ ${errors.length} problem(s):\n` + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}

const activity = {
  id: ACTIVITY_ID,
  template: 'spelling',
  title: 'Vocabulary Words',
  description:
    'Spell the word - Drag or type the letters to their correct positions to spell the answer.',
  theme: 'classroom',
  roundsPerGame: 100,
  rounds: rounds.map(({ word, emoji, hint, image }) => {
    const thai = thaiMap[word];
    if (!thai?.word || !thai?.desc) {
      return image ? { word, emoji, hint, image } : { word, emoji, hint };
    }
    thaiCount += 1;
    const round = { word, emoji, hint, thai: { word: thai.word, desc: thai.desc } };
    if (image) round.image = image;
    return round;
  }),
};

writeFileSync(TARGET, `${JSON.stringify([activity], null, 2)}\n`);
console.log(`✅ wrote ${rounds.length} words (${counts})`);
console.log(`🇹🇭 thai translations attached: ${thaiCount}`);