import { fetchActivity } from './api.js?v=11';
import { createSpellingGame } from './spelling.js?v=14';

const DEFAULT_ACTIVITY_ID = '570b725764f241b1b24d56bbb1d3e9a9';

const params = new URLSearchParams(window.location.search);
const activityId = params.get('activity') || DEFAULT_ACTIVITY_ID;

const templates = {
  spelling: createSpellingGame,
};

const LEVEL_LABELS = {
  1: '3 letters',
  2: '4 letters',
  3: '5 letters',
  4: '6 letters',
  5: '7 letters',
  6: '8 letters',
};

const el = (id) => document.getElementById(id);
const savedLevel = Number(window.localStorage?.getItem('ww.level'));
let selectedLevel = savedLevel >= 1 && savedLevel <= 6 ? savedLevel : 1;

function setupStartScreen(activity) {
  el('activity-title').textContent = activity.title;
  el('activity-description').textContent = activity.description;

  const picker = el('level-picker');
  for (let level = 1; level <= 6; level++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'level-btn' + (level === selectedLevel ? ' selected' : '');
    btn.textContent = `Level ${level} · ${LEVEL_LABELS[level]}`;
    btn.addEventListener('click', () => {
      selectedLevel = level;
      window.localStorage?.setItem('ww.level', String(level));
      picker
        .querySelectorAll('.level-btn')
        .forEach((b, i) => b.classList.toggle('selected', i + 1 === level));
    });
    picker.appendChild(btn);
  }

  el('btn-start').addEventListener('click', async () => {
    const factory = templates[activity.template];
    if (!factory) throw new Error(`Unsupported template: ${activity.template}`);
    const levelActivity = await fetchActivity(activityId, selectedLevel);
    factory({ activity: levelActivity }).start();
  });
}

async function boot() {
  try {
    const activity = await fetchActivity(activityId);
    document.title = activity.title;
    setupStartScreen(activity);
    el('footer-count').textContent = `${activity.rounds.length} words · 6 levels`;
    el('screen-loading').classList.add('hidden');
    el('screen-start').classList.remove('hidden');
  } catch (err) {
    console.error(err);
    el('screen-loading').innerHTML =
      '<p class="loader-text">Could not load this activity. 😢</p>';
  }
}

boot();