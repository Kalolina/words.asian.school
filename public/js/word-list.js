// Word list & definitions page (/words.html).
// Lists every word per level with its English definition and Thai
// translation, plus listen buttons that reuse the server TTS proxy.

import { renderWordVisual } from './word-visual.js';

const DEFAULT_ACTIVITY_ID = '570b725764f241b1b24d56bbb1d3e9a9';
const DEFAULT_VOICE = 'us-jenny-f';

const LEVEL_LABELS = {
  1: '3 letters',
  2: '4 letters',
  3: '5 letters',
  4: '6 letters',
  5: '7 letters',
  6: '8 letters',
};

const el = (id) => document.getElementById(id);

const storage = {
  get(key) {
    try {
      return window.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      window.localStorage?.setItem(key, String(value));
    } catch {
      /* ignore */
    }
  },
};

// ---------- audio (same server TTS proxy as the game) ----------

let audioEl = null;
let playSeq = 0; // bumped per attempt; stale results are ignored

function ttsUrl(params) {
  return '/api/v1/tts?' + new URLSearchParams(params);
}

function tryPlay(url) {
  audioEl?.pause();
  audioEl = new Audio(url);
  return audioEl
    .play()
    .then(
      () => true,
      () => false // autoplay policy / load error (502, network, …)
    );
}

async function speak(text, params, btn) {
  const seq = ++playSeq;
  let ok = await tryPlay(ttsUrl({ q: text, ...params }));
  // Retry once through the Google voice: the server falls back to it when
  // the selected neural voice's source is down. (tl= requests already use
  // Google, so a retry there would be pointless.)
  if (!ok && seq === playSeq && params.voice) {
    ok = await tryPlay(ttsUrl({ q: text, tl: 'en' }));
  }
  if (!ok && seq === playSeq && btn) {
    // Visible feedback so a failed word is never a silent no-op.
    btn.classList.add('listen-error');
    setTimeout(() => btn.classList.remove('listen-error'), 1500);
  }
}

function currentVoice() {
  return el('voice-select')?.value || storage.get('ww.voice') || DEFAULT_VOICE;
}

// ---------- rendering ----------

let allWords = [];
let selectedLevel = Number(storage.get('ww.level')) || 1;
let searchTerm = '';

function wordsForLevel(level) {
  const term = searchTerm.trim().toLowerCase();
  return allWords.filter(
    (w) => w.level === level && (!term || w.word.toLowerCase().includes(term))
  );
}

function renderTabs() {
  const tabs = el('level-tabs');
  tabs.innerHTML = '';
  // Home button first, so it sits to the left of the Level 1 tab.
  // renderTabs() clears the nav, so it is (re)created here each render.
  const home = document.createElement('a');
  home.className = 'btn btn-ghost home-btn words-home-btn';
  home.href = '/';
  home.title = 'Back to the game';
  home.setAttribute('aria-label', 'Home');
  home.textContent = '🏠';
  tabs.appendChild(home);
  for (let level = 1; level <= 6; level++) {
    const count = allWords.filter((w) => w.level === level).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'level-tab' + (level === selectedLevel ? ' selected' : '');
    btn.innerHTML = `Level ${level}<span class="level-tab-sub">${LEVEL_LABELS[level]} · ${count}</span>`;
    btn.addEventListener('click', () => {
      selectedLevel = level;
      storage.set('ww.level', level);
      tabs.querySelectorAll('.level-tab').forEach((b, i) => {
        b.classList.toggle('selected', i + 1 === level);
      });
      renderList();
    });
    tabs.appendChild(btn);
  }
}

function makeListenButton(text, params, label) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'listen-mini';
  btn.textContent = label;
  btn.setAttribute('aria-label', label);
  btn.addEventListener('click', () => speak(text, params, btn));
  return btn;
}

function renderList() {
  const list = el('word-list');
  const words = wordsForLevel(selectedLevel);
  list.innerHTML = '';

  if (!words.length) {
    const empty = document.createElement('p');
    empty.className = 'loader-text';
    empty.textContent = 'No words match your search.';
    list.appendChild(empty);
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'word-grid';

  for (const w of words) {
    const card = document.createElement('article');
    card.className = 'word-card';

    const head = document.createElement('div');
    head.className = 'word-card-head';

    const emoji = document.createElement('span');
    emoji.className = 'word-card-emoji';
    renderWordVisual(emoji, { ...w, emoji: w.emoji || '📘' });

    const word = document.createElement('h2');
    word.className = 'word-card-word';
    word.textContent = w.word;

    head.append(emoji, word);
    head.appendChild(
      makeListenButton(w.word, { voice: currentVoice() }, '🔊')
    );

    const def = document.createElement('p');
    def.className = 'word-card-def';
    def.textContent = w.hint || '';

    card.appendChild(head);
    card.appendChild(def);

    if (w.thai) {
      const thai = document.createElement('div');
      thai.className = 'word-card-thai';
      const thaiWord = document.createElement('span');
      thaiWord.className = 'thai-word';
      thaiWord.textContent = w.thai.word;
      thai.appendChild(thaiWord);
      thai.appendChild(
        makeListenButton(w.thai.word, { tl: 'th' }, '🇹🇭')
      );
      card.appendChild(thai);
      if (w.thai.desc) {
        const desc = document.createElement('p');
        desc.className = 'word-card-thai-desc';
        desc.textContent = w.thai.desc;
        card.appendChild(desc);
      }
    }

    grid.appendChild(card);
  }

  list.appendChild(grid);
}

async function initVoiceSelect() {
  const select = el('voice-select');
  let voices = [];
  try {
    const res = await fetch('/api/v1/voices');
    const body = await res.json();
    voices = Array.isArray(body.data) ? body.data : [];
  } catch {
    voices = [];
  }
  if (!voices.length) voices = [{ id: DEFAULT_VOICE, label: '🇺🇸 US · Female' }];
  for (const v of voices) {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = v.label;
    select.appendChild(opt);
  }
  const saved = storage.get('ww.voice') ?? DEFAULT_VOICE;
  select.value = [...select.options].some((o) => o.value === saved)
    ? saved
    : DEFAULT_VOICE;
  select.addEventListener('change', () => {
    storage.set('ww.voice', select.value);
    // Reload so every listen button re-renders with the newly selected
    // voice (buttons capture the voice at render time).
    window.location.reload();
  });
}

async function init() {
  try {
    // Resolve the activity id from the API (keeps the page data-driven).
    const actRes = await fetch('/api/v1/activities');
    if (!actRes.ok) throw new Error('API error');
    const activities = (await actRes.json()).data ?? [];
    const activityId = activities[0]?.id ?? DEFAULT_ACTIVITY_ID;

    const wordsRes = await fetch(`/api/v1/activities/${activityId}/words`);
    if (!wordsRes.ok) throw new Error('API error');
    allWords = (await wordsRes.json()).data ?? [];
  } catch (err) {
    el('word-list').innerHTML =
      '<p class="loader-text">Could not load words. Is the server running?</p>';
    return;
  }

  renderTabs();
  renderList();

  el('word-search').addEventListener('input', (e) => {
    searchTerm = e.target.value || '';
    renderList();
  });
}

initVoiceSelect();
init();