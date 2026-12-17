/**
 * Regression test: switching levels must not leave stale game instances
 * behind. main.js spawns a fresh game per Play click; before the fix every
 * instance stacked listeners on the shared DOM, so old levels' handlers
 * kept firing — the previous phrase was spoken on top of the new level's
 * audio ("jumbled doubled output") and the voice dropdown accumulated
 * duplicate options.
 *
 * Run: node tests/level-switch.test.mjs
 */
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'http://localhost:3000/', pretendToBeVisual: true });
const { window } = dom;

// --- API stubs -----------------------------------------------------------
const mkActivity = (word) => ({
  id: '570b725764f241b1b24d56bbb1d3e9a9',
  template: 'spelling',
  title: 'Vocabulary Words',
  description: 'test',
  rounds: [{ word, emoji: '🐾', hint: `hint for ${word}` }],
});

const VOICES = {
  data: [
    { id: 'us-jenny-f', region: 'US', label: '🇺🇸 US · Female' },
    { id: 'uk-sophia-f', region: 'UK', label: '🇬🇧 UK · Female' },
  ],
};

globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('/voices')) return { ok: true, json: async () => VOICES };
  const level = new URL(u, 'http://localhost:3000').searchParams.get('level');
  return { ok: true, json: async () => ({ data: mkActivity(level === '2' ? 'dog' : 'cat') }) };
};

// Audio stub: every speak() constructs one Audio — that is our "output" counter.
const audioLog = [];
class AudioStub {
  constructor(url) {
    this.url = url;
    this.playbackRate = 1;
    audioLog.push(url);
  }
  play() { return Promise.resolve(); }
  pause() {}
}
globalThis.Audio = AudioStub;

globalThis.window = window;
globalThis.document = window.document;

// --- boot ----------------------------------------------------------------
await import('../public/js/main.js');
await new Promise((r) => setTimeout(r, 50));

const doc = window.document;
const visible = (id) => !doc.getElementById(id).classList.contains('hidden');
const click = (id) => doc.getElementById(id).click();

// --- level 1 ("cat") ------------------------------------------------------
click('btn-start');
await new Promise((r) => setTimeout(r, 50));
assert.ok(visible('screen-game'), 'game screen visible after Play');
assert.equal(doc.querySelectorAll('#answer-row .slot').length, 3, 'level 1: "cat" has 3 slots');

audioLog.length = 0;
click('btn-speak');
await new Promise((r) => setTimeout(r, 20));
assert.equal(audioLog.length, 1, `level 1: Listen speaks exactly once (got ${audioLog.length})`);
console.log('✓ level 1: Listen speaks the hint exactly once');

// --- home -> level 2 ("dog") -> play again --------------------------------
click('btn-home');
assert.ok(visible('screen-start'), 'home returns to start screen');
doc.querySelectorAll('#level-picker .level-btn')[1].click(); // Level 2
click('btn-start');
await new Promise((r) => setTimeout(r, 50));
assert.ok(visible('screen-game'), 'level 2 game visible');
assert.equal(doc.querySelectorAll('#answer-row .slot').length, 3, 'level 2: "dog" has 3 slots');
console.log('✓ level 2 starts cleanly from the start screen');

// Voice dropdown must be rebuilt, not appended-to, on every start.
const optionValues = [...doc.querySelectorAll('#voice-select option')].map((o) => o.value);
assert.equal(
  new Set(optionValues).size,
  optionValues.length,
  'voice options must not be duplicated across level switches'
);
assert.ok(optionValues.includes('us-jenny-f'), 'voice options are populated');
console.log('✓ voice dropdown has no duplicate options after a level switch');

// THE regression: Listen must speak exactly one phrase — the new level's —
// with no carry-over audio from the previous level's instance.
audioLog.length = 0;
click('btn-speak');
await new Promise((r) => setTimeout(r, 20));
assert.equal(
  audioLog.length,
  1,
  `level 2: Listen must speak exactly once with no carry-over (got ${audioLog.length})`
);
assert.equal(
  new URL(audioLog[0], 'http://localhost:3000').searchParams.get('q'),
  'hint for dog',
  'the spoken phrase belongs to the new level'
);
console.log('✓ level 2: Listen speaks only the new phrase (no doubled/jumbled output)');

// Solving + advancing must also stay single-instance: Next moves exactly one word.
// Fill "dog" and check.
const tileFor = (ch) => [...doc.querySelectorAll('#tray .tile')].find((t) => t.textContent === ch);
for (const ch of 'dog') tileFor(ch).click();
click('btn-check');
await new Promise((r) => setTimeout(r, 700)); // post-controls appear after ~600ms
assert.ok(
  !doc.getElementById('post-controls').classList.contains('hidden'),
  'post-controls visible after solving'
);
audioLog.length = 0;
click('btn-word');
await new Promise((r) => setTimeout(r, 20));
assert.equal(audioLog.length, 1, `🔊 Word speaks exactly once (got ${audioLog.length})`);
console.log('✓ solving + "🔊 Word" replay stay single-instance');

console.log('LEVEL-SWITCH REGRESSION TEST PASSED ✔');