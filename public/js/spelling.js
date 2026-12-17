/**
 * "Spell the word" game (spelling template).
 * Pure state helpers at the top, DOM rendering below.
 */

import { renderWordVisual } from './word-visual.js?v=1';

// ---------- Pure logic (unit-testable) ----------

export function shuffle(list, rng = Math.random) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Shuffle letters for the tray, guaranteeing the result is NOT already
 * spelled correctly (no free wins by copying tray order).
 * Falls back gracefully when every letter is identical (e.g. "tee"-> impossible
 * to differ only if all letters equal), in which case order is returned as-is.
 */
export function shuffledLetters(word, rng = Math.random) {
  const letters = [...word];
  if (new Set(letters).size <= 1) return letters;
  let result;
  let attempts = 0;
  do {
    result = shuffle(letters, rng);
    attempts += 1;
  } while (result.join('') === word && attempts < 50);
  // Pathological retry-limit case: swap two positions manually.
  if (result.join('') === word && result.length > 1) {
    const i = result[0] === result[1] ? 1 : 0;
    [result[i], result[i + 1]] = [result[i + 1], result[i]];
  }
  return result;
}

export function scoreFor({ wordLength, usedHint, attempts }) {
  const base = wordLength * 10;
  const penalty = (attempts - 1) * 5 + (usedHint ? 15 : 0);
  return Math.max(wordLength * 5, base - penalty);
}

export function starsFor(accuracy) {
  if (accuracy >= 0.9) return 3;
  if (accuracy >= 0.7) return 2;
  if (accuracy >= 0.4) return 1;
  return 0;
}

// ---------- Speech (online natural voices only) ----------

export const DEFAULT_VOICE = 'us-jenny-f';

/**
 * All speech goes through the server TTS proxy (/api/v1/tts) which serves
 * Redis-cached, natural online voices (see src/routes/tts.js for the voice
 * registry). Device speech synthesis is deliberately NOT used: it sounds
 * robotic and varies between machines.
 */
function createSpeech() {
  let audioEl = null;
  let generation = 0; // bumped on every new play(); stale results are ignored

  /**
   * Play a URL. Resolves to:
   *  'played'      – audio is playing
   *  'blocked'     – browser autoplay policy (needs a user gesture)
   *  'interrupted' – superseded by a newer play() call (user switched voice,
   *                  pressed another button, …); never an error
   *  'error'       – the audio genuinely failed to load (bad id / network)
   */
  function play(url, rate) {
    const gen = ++generation;
    const el = new Audio(url);
    el.playbackRate = rate; // speed; slight pitch shift is acceptable
    audioEl?.pause();
    audioEl = el;
    return el
      .play()
      .then(() => (gen === generation ? 'played' : 'interrupted'))
      .catch((err) => {
        if (gen !== generation) return 'interrupted';
        // NotAllowedError: autoplay policy (needs a user gesture).
        // AbortError: load interrupted (pause or a newer play() took over).
        if (err?.name === 'NotAllowedError') return 'blocked';
        if (err?.name === 'AbortError') return 'interrupted';
        return 'error';
      });
  }

  function urlFor(text, params) {
    return '/api/v1/tts?' + new URLSearchParams({ q: text, ...params });
  }

  let noticeEl = null;
  let noticeTimer = null;
  function showNotice(msg) {
    document.getElementById('speech-notice')?.remove();
    clearTimeout(noticeTimer);
    noticeEl = document.createElement('div');
    noticeEl.id = 'speech-notice';
    noticeEl.className = 'speech-notice';
    noticeEl.textContent = msg;
    document.body.appendChild(noticeEl);
    noticeTimer = setTimeout(() => noticeEl?.remove(), 4000);
  }

  return {
    stop() {
      audioEl?.pause();
    },
    /**
     * @param text        text to speak
     * @param opts.rate   0.5..1.5
     * @param opts.voice  online voice id (English)
     * @param opts.lang   when set, speaks this language via Google TTS (Thai)
     */
    async speak(text, { rate = 1, voice = DEFAULT_VOICE, lang } = {}) {
      if (!text) return;
      let result;
      try {
        result = await play(urlFor(text, lang ? { tl: lang } : { voice }), rate);
      } catch {
        result = 'error';
      }
      if (result === 'error' && !lang) {
        // Fallback: the default Google US voice (broken voice id / network).
        // 'blocked'/'interrupted' must NOT trigger the fallback: a newer
        // request owns playback now, and stealing it back would cut audio.
        try {
          result = await play(urlFor(text, { tl: 'en' }), rate);
        } catch {
          result = 'error';
        }
      }
      if (result === 'error') {
        showNotice('Audio playback failed — check your connection and try again.');
      }
    },
  };
}

// ---------- Game ----------

const el = (id) => document.getElementById(id);

// Safe storage: works in browsers, degrades silently when blocked (private mode, tests).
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
      window.localStorage?.setItem(key, value);
    } catch {
      /* ignore */
    }
  },
};

/**
 * The one game instance currently wired to the DOM. main.js creates a fresh
 * instance on every Play click (each level), so starting a new game MUST
 * deactivate the previous one — otherwise stale listeners keep firing and
 * old phrases/words get spoken on top of the new level's audio.
 */
let activeGame = null;

export function createSpellingGame({ activity }) {
  const rounds = shuffle(activity.rounds).slice(0, activity.roundsPerGame ?? 12);
  const speech = createSpeech();

  // Listener bookkeeping: every addEventListener goes through on(), so
  // deactivate() can remove exactly what bind()/initVoiceControls() added.
  const unbindFns = [];
  let dead = false; // true once a newer game instance took over
  const on = (target, type, handler) => {
    target.addEventListener(type, handler);
    unbindFns.push(() => target.removeEventListener(type, handler));
  };

  const screens = {
    game: el('screen-game'),
    start: el('screen-start'),
    results: el('screen-results'),
    loading: el('screen-loading'),
  };

  const state = {
    index: 0,
    score: 0,
    earned: 0,
    attempts: 0,
    usedHint: false,
    tiles: [], // { letter, used, tileEl }
    slots: [], // { letter, tileEl, fixed, slotEl }
    selectedSlot: -1,
    checking: false,
    mode: 'play', // 'play' | 'review'
    currentWord: '',
    currentRound: null,
    revealed: false, // true once the answer has been given away (solved/review)
  };

  // ----- screens -----

  function showScreen(name) {
    for (const [key, node] of Object.entries(screens)) {
      node.classList.toggle('hidden', key !== name);
    }
    if (name !== 'game') speech.stop();
  }

  // ----- rendering -----

  function renderProgress(labelOverride = null) {
    el('progress-label').textContent =
      labelOverride ?? `Word ${state.index + 1} / ${rounds.length}`;
    el('score').textContent = `⭐ ${state.score}`;
    el('progress-fill').style.width = `${(state.index / rounds.length) * 100}%`;
  }

  function showPostControls(show) {
    el('post-controls').classList.toggle('hidden', !show);
    el('game-controls').classList.toggle('hidden', show);
    el('btn-back').classList.toggle('hidden', state.index === 0);
    el('btn-next').textContent = 'Next →';
  }

  function renderRound(idx = state.index) {
    const round = rounds[idx];
    state.attempts = 0;
    state.usedHint = false;
    state.selectedSlot = -1;
    state.currentWord = round.word;
    state.currentRound = round;
    state.revealed = false;

    renderWordVisual(el('word-emoji'), round);
    el('word-solved').classList.add('hidden');
    el('word-thai').classList.add('hidden');
    el('btn-thai').classList.add('hidden');
    showPostControls(false);
    const hintEl = el('word-hint');
    hintEl.textContent = round.hint ?? '';
    hintEl.classList.remove('revealed');

    // Slots
    const answerRow = el('answer-row');
    answerRow.innerHTML = '';
    answerRow.classList.remove('correct', 'wrong');
    state.slots = [];
    for (let i = 0; i < round.word.length; i++) {
      const slotEl = document.createElement('div');
      slotEl.className = 'slot';
      slotEl.dataset.index = String(i);
      answerRow.appendChild(slotEl);
      state.slots.push({ letter: null, tileEl: null, fixed: false, slotEl });
    }

    // Letter tray (shuffled letters of the word)
    const tray = el('tray');
    tray.innerHTML = '';
    state.tiles = shuffledLetters(round.word).map((letter) => {
      const tileEl = document.createElement('div');
      tileEl.className = 'tile';
      tileEl.textContent = letter;
      tileEl.draggable = true;
      tray.appendChild(tileEl);
      return { letter, used: false, tileEl };
    });
    state.tiles.forEach(({ tileEl }, i) => tileEl.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', String(i));
    }));

    renderProgress();
    updateCheckButton();
    showScreen('game');
  }

  /** Show a previously solved word for review (locked, no scoring). */
  function enterReview() {
    if (state.index === 0) return;
    state.mode = 'review';
    state.checking = false; // allow filling locked review tiles
    const idx = state.index - 1;
    renderRound(idx);
    const round = rounds[idx];

    renderProgress(`📖 Review ${idx + 1} / ${rounds.length}`);
    const solved = el('word-solved');
    solved.textContent = round.word.toUpperCase();
    solved.classList.remove('hidden');
    showThai(round);
    state.revealed = true;

    for (let i = 0; i < round.word.length; i++) {
      const tileIndex = state.tiles.findIndex((t) => t.letter === round.word[i] && !t.used);
      if (tileIndex !== -1) placeTile(tileIndex, i);
      const slot = state.slots[i];
      slot.fixed = true;
      slot.slotEl.classList.add('correct');
      slot.tileEl?.classList.add('locked');
    }
    el('answer-row').classList.add('correct');

    el('game-controls').classList.add('hidden');
    el('post-controls').classList.remove('hidden');
    el('btn-back').classList.add('hidden');
    el('btn-next').textContent = '↩ Continue';
    speakWord(round.word);
  }

  function updateCheckButton() {
    const filled = state.slots.filter((s) => s.letter).length;
    el('btn-check').disabled = filled !== state.slots.length || state.checking;
  }

  function updateSelection() {
    state.slots.forEach((s, i) => {
      s.slotEl.classList.toggle('selected', i === state.selectedSlot);
    });
  }

  // ----- interactions -----

  function placeTile(tileIndex, slotIndex = -1) {
    const tile = state.tiles[tileIndex];
    if (!tile || tile.used || state.checking) return;

    // Prefer the selected empty slot, else the first empty slot.
    let target = -1;
    if (slotIndex >= 0 && !state.slots[slotIndex].letter && !state.slots[slotIndex].fixed) {
      target = slotIndex;
    } else {
      target = state.slots.findIndex((s) => !s.letter && !s.fixed);
    }
    if (target === -1) return;

    const slot = state.slots[target];
    slot.letter = tile.letter;
    slot.tileEl = tile.tileEl;
    tile.used = true;
    tile.tileEl.classList.add('used');
    slot.slotEl.appendChild(tile.tileEl);
    state.selectedSlot = -1;
    updateSelection();
    updateCheckButton();
  }

  function removeFromSlot(slotIndex) {
    const slot = state.slots[slotIndex];
    if (!slot || !slot.letter || slot.fixed || state.checking) return;
    const tile = state.tiles.find((t) => t.tileEl === slot.tileEl);
    if (tile) tile.used = false;
    slot.tileEl.classList.remove('used', 'revealed');
    el('tray').appendChild(slot.tileEl);
    slot.letter = null;
    slot.tileEl = null;
    updateCheckButton();
  }

  function clearAll() {
    for (let i = state.slots.length - 1; i >= 0; i--) removeFromSlot(i);
  }

  function selectOrRemove(slotIndex) {
    const slot = state.slots[slotIndex];
    if (!slot || state.checking) return;
    if (slot.fixed) return;
    if (slot.letter) {
      removeFromSlot(slotIndex);
      state.selectedSlot = -1;
    } else {
      state.selectedSlot = state.selectedSlot === slotIndex ? -1 : slotIndex;
    }
    updateSelection();
  }

  function useHint() {
    if (state.usedHint || state.checking) return;
    const round = rounds[state.index];
    const slotIndex = state.slots.findIndex((s) => !s.letter && !s.fixed);
    if (slotIndex === -1) return;
    const letter = round.word[slotIndex];
    const tileIndex = state.tiles.findIndex((t) => t.letter === letter && !t.used);
    if (tileIndex === -1) return;
    placeTile(tileIndex, slotIndex);
    const slot = state.slots[slotIndex];
    slot.tileEl.classList.add('revealed');
    slot.fixed = true;
    state.usedHint = true;
    const hintEl = el('word-hint');
    hintEl.textContent = round.hint ?? '';
    hintEl.classList.add('revealed');
  }

  function check() {
    if (state.checking) return;
    const round = rounds[state.index];
    const answer = state.slots.map((s) => s.letter ?? '').join('');
    state.attempts += 1;

    const answerRow = el('answer-row');
    if (answer === round.word) {
      state.checking = true;
      answerRow.classList.add('correct');
      state.slots.forEach((s) => s.slotEl.classList.add('correct'));
      state.earned += scoreFor({
        wordLength: round.word.length,
        usedHint: state.usedHint,
        attempts: state.attempts,
      });
      state.score = state.earned;
      renderProgress();
      confetti(40);

      // Reveal the word, speak it, then let the student control the pace.
      const solved = el('word-solved');
      solved.textContent = round.word.toUpperCase();
      solved.classList.remove('hidden');
      showThai(round);
      state.revealed = true;
      speakWord(round.word);
      setTimeout(() => {
        if (state.checking) showPostControls(true);
      }, 600);
    } else {
      answerRow.classList.add('wrong');
      state.slots.forEach((s) => s.slotEl.classList.add('wrong'));
      setTimeout(() => {
        answerRow.classList.remove('wrong');
        state.slots.forEach((s) => s.slotEl.classList.remove('wrong'));
      }, 450);
    }
  }

  /** Leave the game and return to the start screen (level picker). */
  function goHome() {
    state.checking = false;
    state.mode = 'play';
    showScreen('start'); // showScreen() stops any playing audio
  }

  function goToNext() {
    state.index += 1;
    state.checking = false;
    state.mode = 'play';
    if (state.index >= rounds.length) {
      showScreen('results');
      const stars = Math.max(1, starsFor(state.earned / totalPossible()));
      el('result-stars').textContent = '⭐'.repeat(stars) + '☆'.repeat(3 - stars);
      el('result-score').textContent = `You scored ${state.earned} points`;
      confetti(120);
    } else {
      renderRound();
    }
  }

  function totalPossible() {
    return rounds.reduce((sum, r) => sum + r.word.length * 10, 0);
  }

  function skip() {
    if (state.checking) return;
    goToNext();
  }

  // ----- speech -----

  function speakSentence() {
    const round = rounds[state.index];
    const text = round.hint ?? '';
    if (text) speech.speak(text, { rate: currentRate(), voice: selectedVoice() });
  }

  function speakWord(word) {
    if (word) speech.speak(word, { rate: currentRate(), voice: selectedVoice() });
  }

  function speakThai(word) {
    if (word) speech.speak(word, { rate: currentRate(), lang: 'th' });
  }

  /** Show the Thai translation + button (when the word has Thai data). */
  function showThai(round) {
    const has = Boolean(round?.thai);
    el('btn-thai').classList.toggle('hidden', !has);
    const wordEl = el('word-thai');
    wordEl.textContent = has ? round.thai.word : '';
    wordEl.classList.toggle('hidden', !has);
    el('thai-tooltip').textContent = has ? round.thai.desc : '';
  }

  function currentRate() {
    return Number(el('speed-select').value) || 0.8;
  }

  function selectedVoice() {
    return el('voice-select').value || DEFAULT_VOICE;
  }

  /** Populate the dropdown with the curated online voices (grouped US / UK). */
  async function initVoiceControls() {
    const select = el('voice-select');
    let voices = [];
    try {
      const res = await fetch('/api/v1/voices');
      const list = await res.json();
      voices = Array.isArray(list.data) ? list.data : [];
    } catch {
      voices = [];
    }
    if (dead) return; // a newer level took over while we were fetching
    if (!voices.length) voices = [{ id: DEFAULT_VOICE, region: 'US', label: '🇺🇸 US · Female' }];

    // Rebuild from scratch: a previous level's options must not linger.
    select.innerHTML = '';

    const regions = [...new Set(voices.map((v) => v.region))];
    for (const region of regions) {
      const group = document.createElement('optgroup');
      group.label = region === 'US' ? 'United States' : 'United Kingdom';
      for (const v of voices.filter((x) => x.region === region)) {
        const opt = document.createElement('option');
        opt.value = v.id;
        opt.textContent = v.label;
        group.appendChild(opt);
      }
      select.appendChild(group);
    }

    const saved = storage.get('ww.voice') ?? DEFAULT_VOICE;
    select.value = [...select.options].some((o) => o.value === saved) ? saved : DEFAULT_VOICE;

    const savedRate = storage.get('ww.rate');
    if (savedRate) el('speed-select').value = savedRate;

    // Preview the new voice/speed only once the answer is already revealed —
    // speaking the word mid-round would give the answer away.
    const previewVoice = () => {
      if (state.revealed) speakWord(state.currentWord);
    };
    on(select, 'change', () => {
      storage.set('ww.voice', selectedVoice());
      previewVoice();
    });
    on(el('speed-select'), 'change', (e) => {
      storage.set('ww.rate', e.target.value);
      previewVoice();
    });
  }

  // ----- keyboard -----

  function onKeydown(e) {
    if (screens.game.classList.contains('hidden')) return;
    if (e.key === 'Enter') {
      if (!el('post-controls').classList.contains('hidden')) {
        el('btn-next').click();
      } else if (!el('btn-check').disabled) {
        check();
      }
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      for (let i = state.slots.length - 1; i >= 0; i--) {
        if (state.slots[i].letter && !state.slots[i].fixed) {
          removeFromSlot(i);
          break;
        }
      }
    } else if (/^[a-zA-Z]$/.test(e.key)) {
      const letter = e.key.toLowerCase();
      const tileIndex = state.tiles.findIndex((t) => t.letter === letter && !t.used);
      if (tileIndex !== -1) placeTile(tileIndex);
    }
  }

  // ----- wiring (event delegation: no per-tile click listeners) -----

  function bind() {
    // NOTE: deliberately no listener on #btn-start — the start screen is
    // owned by main.js, which spawns a fresh instance per Play click.
    // Binding it here would stack a handler from every previous level.

    // Letter tray: click = place into selected/first empty slot.
    on(el('tray'), 'click', (e) => {
      const tileEl = e.target.closest('.tile');
      if (!tileEl) return;
      const tileIndex = state.tiles.findIndex((t) => t.tileEl === tileEl);
      if (tileIndex !== -1) placeTile(tileIndex, state.selectedSlot);
    });

    // Answer row: click empty slot = select; click filled = return letter.
    on(el('answer-row'), 'click', (e) => {
      const slotEl = e.target.closest('.slot');
      if (!slotEl) return;
      selectOrRemove(Number(slotEl.dataset.index));
    });

    // Drag & drop onto any empty slot.
    on(el('answer-row'), 'dragover', (e) => {
      const slotEl = e.target.closest('.slot');
      if (!slotEl) return;
      e.preventDefault();
      slotEl.classList.add('drag-over');
    });
    on(el('answer-row'), 'dragleave', (e) => {
      e.target.closest('.slot')?.classList.remove('drag-over');
    });
    on(el('answer-row'), 'drop', (e) => {
      const slotEl = e.target.closest('.slot');
      if (!slotEl) return;
      e.preventDefault();
      slotEl.classList.remove('drag-over');
      const tileIndex = Number(e.dataTransfer.getData('text/plain'));
      placeTile(tileIndex, Number(slotEl.dataset.index));
    });

    on(el('btn-check'), 'click', check);
    on(el('btn-clear'), 'click', clearAll);
    on(el('btn-hint'), 'click', useHint);
    on(el('btn-skip'), 'click', skip);
    on(el('btn-restart'), 'click', () => window.location.reload());
    on(el('btn-speak'), 'click', speakSentence);
    on(el('btn-word'), 'click', () => speakWord(state.currentWord));
    on(el('btn-thai'), 'click', () => {
      const thai = state.currentRound?.thai;
      if (thai) speakThai(thai.word);
    });
    on(el('btn-next'), 'click', () => {
      if (state.mode === 'review') {
        state.mode = 'play';
        renderRound();
      } else {
        goToNext();
      }
    });
    on(el('btn-back'), 'click', enterReview);
    on(el('btn-home'), 'click', goHome);
    on(document, 'keydown', onKeydown);
  }

  /** Tear this instance down: remove all its listeners and stop its audio. */
  function deactivate() {
    dead = true;
    for (const off of unbindFns.splice(0)) off();
    speech.stop();
    if (activeGame === api) activeGame = null;
  }

  const api = {
    /** Start playing immediately (the start/level screen is owned by main.js). */
    start() {
      if (dead) return;
      // Only one game may be wired to the DOM at a time: the previous level's
      // instance is deactivated first so its handlers/audio never overlap.
      if (activeGame && activeGame !== api) activeGame.deactivate();
      activeGame = api;
      el('activity-title').textContent = activity.title;
      el('activity-description').textContent = activity.description;
      el('footer-count').textContent = `${rounds.length} words · ${activity.template}`;
      bind();
      initVoiceControls();
      state.index = 0;
      renderRound();
    },
    deactivate,
  };

  return api;
}

// ---------- Confetti ----------

function confetti(count) {
  const layer = el('confetti-layer');
  const colors = ['#ffc42e', '#e8503a', '#58b447', '#41b7e8', '#ffffff', '#ff8fb3'];
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = colors[Math.floor(Math.random() * colors.length)];
    piece.style.animationDuration = `${1.4 + Math.random() * 1.6}s`;
    piece.style.animationDelay = `${Math.random() * 0.4}s`;
    layer.appendChild(piece);
    setTimeout(() => piece.remove(), 3600);
  }
}