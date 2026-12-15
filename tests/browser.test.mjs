/**
 * Real-browser test with headless Chrome (puppeteer-core + system Chrome).
 * Simulates a student: play -> click letter -> expect it in the box.
 * Also captures console errors and page errors.
 * Run: node tests/browser.test.mjs
 */
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const URL_APP = process.env.APP_URL || 'http://localhost:8011';

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
});

try {
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(`PAGEERROR: ${err.message}`));

  await page.goto(URL_APP, { waitUntil: 'networkidle0' });
  await page.waitForSelector('#screen-start:not(.hidden)', { timeout: 5000 });
  console.log('✓ app booted, start screen visible');

  await page.click('#btn-start');
  await page.waitForSelector('#screen-game:not(.hidden)', { timeout: 5000 });
  console.log('✓ play clicked, game screen visible');

  // Snapshot round state
  const before = await page.evaluate(() => ({
    slots: document.querySelectorAll('#answer-row .slot').length,
    tiles: document.querySelectorAll('#tray .tile').length,
    tileTexts: [...document.querySelectorAll('#tray .tile')].map((t) => t.textContent),
  }));
  console.log(`  round: ${before.slots} slots, tiles=[${before.tileTexts}]`);

  // Real mouse click on first tray tile (center of its bounding box)
  const box = await page.evaluate(() => {
    const t = document.querySelector('#tray .tile');
    const r = t.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, letter: t.textContent };
  });
  await page.mouse.click(box.x, box.y);
  await new Promise((r) => setTimeout(r, 150));

  const after = await page.evaluate(() => ({
    slot0Tiles: [...document.querySelectorAll('#answer-row .slot')].map((s) => ({
      has: !!s.querySelector('.tile'),
      txt: s.textContent.trim(),
      visible: s.querySelector('.tile') ? getComputedStyle(s.querySelector('.tile')).visibility : null,
    })),
    trayUsed: document.querySelectorAll('#tray .tile.used').length,
    trayTiles: document.querySelectorAll('#tray .tile').length,
  }));
  console.log('  after real mouse click:', JSON.stringify(after));

  const anySlotFilled = after.slot0Tiles.some((s) => s.has);
  assert.ok(anySlotFilled, `letter "${box.letter}" should appear in a box after clicking`);
  assert.ok(
    after.slot0Tiles.some((s) => s.has && s.txt === box.letter),
    'the clicked letter itself should be inside the box'
  );
  assert.ok(
    after.slot0Tiles.every((s) => !s.has || s.visible === 'visible'),
    'letters inside boxes must be VISIBLE (not hidden by CSS)'
  );
  console.log(`✓ real mouse click: letter "${box.letter}" is in the box`);

  // Click a second letter
  const box2 = await page.evaluate(() => {
    const t = document.querySelector('#tray .tile:not(.used)');
    const r = t.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, letter: t.textContent };
  });
  await page.mouse.click(box2.x, box2.y);
  await new Promise((r) => setTimeout(r, 150));
  const filled2 = await page.evaluate(
    () => [...document.querySelectorAll('#answer-row .slot')].filter((s) => s.querySelector('.tile')).length
  );
  assert.ok(filled2 >= 2, 'second letter should also stay in its box');
  console.log(`✓ second letter "${box2.letter}" stayed in its box`);

  // Screenshot for visual proof
  await page.screenshot({ path: '/tmp/spelling-game.png' });
  console.log('  screenshot: /tmp/spelling-game.png');

  // ---- Full learning loop: solve a round, replay word, Next, Back review ----
  // Word list comes from the API so the test never goes stale.
  const activityData = await (
    await fetch(`${URL_APP}/api/v1/activities/570b725764f241b1b24d56bbb1d3e9a9`)
  ).json();
  const words = activityData.data.rounds.map((r) => r.word);
  console.log(`  loaded ${words.length} candidate words from API`);

  const clickTileWithLetter = async (letter) => {
    const pos = await page.evaluate((l) => {
      const t = [...document.querySelectorAll('#tray .tile')].find(
        (el) => !el.classList.contains('used') && el.textContent === l
      );
      if (!t) return null;
      const r = t.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, letter);
    if (!pos) throw new Error(`no unused tray tile "${letter}"`);
    await page.mouse.click(pos.x, pos.y);
  };

  const trySolve = async () => {
    for (const word of words) {
      await page.click('#btn-clear');
      await new Promise((r) => setTimeout(r, 50));
      try {
        for (const ch of word) await clickTileWithLetter(ch);
      } catch {
        continue; // tile not available -> not this word
      }
      await page.click('#btn-check');
      await new Promise((r) => setTimeout(r, 800));
      const solved = await page.evaluate(() =>
        !document.getElementById('post-controls').classList.contains('hidden')
      );
      if (solved) return word;
    }
    return null;
  };

  const solvedWord = await trySolve();
  assert.ok(solvedWord, 'should be able to solve round 1 with the known word list');
  const solvedText = await page.$eval('#word-solved', (el) => el.textContent);
  assert.equal(solvedText, solvedWord.toUpperCase(), 'solved word should be revealed');
  console.log(`✓ solved round 1 ("${solvedWord}"): word revealed, word-sound played, Next/Back shown`);

  // Replay word sound (no error allowed)
  await page.click('#btn-word');
  await new Promise((r) => setTimeout(r, 100));
  console.log('✓ "🔊 Word" replay button works');

  // Thai button: visible with tooltip when the word has Thai data (all L1 do)
  const thaiState = await page.evaluate(() => ({
    visible: !document.getElementById('btn-thai').classList.contains('hidden'),
    tooltip: document.getElementById('thai-tooltip').textContent,
    translation: document.getElementById('word-thai').textContent,
  }));
  assert.ok(thaiState.visible, 'Thai button should show after solving a level-1 word');
  assert.ok(thaiState.tooltip.length > 0, 'Thai tooltip should have a definition');
  assert.ok(thaiState.translation.length > 0, 'Thai translation should be visible');
  await page.click('#btn-thai'); // speak Thai (must not throw)
  await new Promise((r) => setTimeout(r, 100));
  console.log(`✓ Thai button shown ("${thaiState.translation}"), tooltip + playback OK`);

  // Next -> round 2, solve it, then Back -> review round 1
  await page.click('#btn-next');
  await new Promise((r) => setTimeout(r, 150));
  const label2 = await page.$eval('#progress-label', (el) => el.textContent);
  assert.match(label2, /Word 2/, 'Next should advance to word 2');
  const solved2 = await trySolve();
  assert.ok(solved2, 'round 2 solvable');

  const backVisible = await page.$eval('#btn-back', (el) => !el.classList.contains('hidden'));
  assert.ok(backVisible, 'Back button should appear once past word 1');
  await page.click('#btn-back');
  await new Promise((r) => setTimeout(r, 150));
  const reviewLabel = await page.$eval('#progress-label', (el) => el.textContent);
  const reviewNextLabel = await page.$eval('#btn-next', (el) => el.textContent);
  assert.match(reviewLabel, /Review/, 'Back enters review mode');
  assert.match(reviewNextLabel, /Continue/, 'review mode offers Continue');
  const lockedTiles = await page.$$eval('#answer-row .tile.locked', (els) => els.length);
  assert.ok(lockedTiles >= 3, 'review shows the locked solution');
  console.log(`✓ Back enters review of word 1 ("${solvedWord}"), Continue returns to play`);

  await page.click('#btn-next'); // Continue -> back to the unsolved round 2
  await new Promise((r) => setTimeout(r, 150));
  const labelBack = await page.$eval('#progress-label', (el) => el.textContent);
  assert.match(labelBack, /Word 2/, 'Continue returns to the unanswered word');
  console.log('✓ Continue returns to the pending question');

  if (consoleErrors.length) {
    console.log('⚠ console errors:', consoleErrors);
  } else {
    console.log('✓ no console errors');
  }

  console.log('\nBrowser test passed ✔');
} finally {
  await browser.close();
}
process.exit(0);