import { Router } from 'express';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cacheGet, cacheSet, cacheEnabled } from '../services/tts-cache.js';

const GOOGLE = 'https://translate.google.com/translate_tts';
const MAX_TEXT = 180; // keep it to single words/sentences, never abuse upstream
const LANG_RE = /^[a-z]{2}(-[a-zA-Z0-9]+)*$/;

/**
 * Curated natural online voices: 5 US + 5 UK, all Microsoft neural voices
 * via edge-tts (free, no API key). Device speech synthesis and the old
 * streamelements/Polly gateway were removed: robotic / rate-limited.
 *
 * `source: 'edge'`   -> Microsoft neural voices through the edge-tts CLI
 * `source: 'google'` -> Google Translate TTS (one natural voice per locale)
 *
 * Note: Sonia/Maisie/Ryan are not in edge-tts --list-voices anymore but the
 * synthesis endpoint still serves them (verified 2026-12). If Microsoft ever
 * removes one, synthesis returns empty audio -> we 502 and never cache it.
 */
export const TTS_VOICES = [
  { id: 'us-jenny-f', region: 'US', label: '🇺🇸 US · Female', source: 'edge', edge: 'en-US-JennyNeural' },
  { id: 'us-michelle-f', region: 'US', label: '🇺🇸 US · Female 2', source: 'edge', edge: 'en-US-MichelleNeural' },
  { id: 'us-emma-f', region: 'US', label: '🇺🇸 US · Female 3', source: 'edge', edge: 'en-US-EmmaNeural' },
  { id: 'us-guy-m', region: 'US', label: '🇺🇸 US · Male', source: 'edge', edge: 'en-US-GuyNeural' },
  { id: 'us-andrew-m', region: 'US', label: '🇺🇸 US · Male 2', source: 'edge', edge: 'en-US-AndrewNeural' },
  { id: 'uk-sonia-f', region: 'UK', label: '🇬🇧 UK · Female', source: 'edge', edge: 'en-GB-SoniaNeural' },
  { id: 'uk-maisie-f', region: 'UK', label: '🇬🇧 UK · Female 2', source: 'edge', edge: 'en-GB-MaisieNeural' },
  { id: 'uk-hollie-f', region: 'UK', label: '🇬🇧 UK · Female 3', source: 'edge', edge: 'en-GB-HollieNeural' },
  { id: 'uk-ryan-m', region: 'UK', label: '🇬🇧 UK · Male', source: 'edge', edge: 'en-GB-RyanNeural' },
  { id: 'uk-oliver-m', region: 'UK', label: '🇬🇧 UK · Male 2', source: 'edge', edge: 'en-GB-OliverNeural' },
];

const DEFAULT_VOICE_ID = 'us-jenny-f';

// Where to find the edge-tts binary (first executable wins).
const EDGE_CANDIDATES = [
  process.env.EDGE_TTS,
  `${os.homedir()}/edge-tts-venv/bin/edge-tts`,
  '/opt/edge-tts-venv/bin/edge-tts',
  '/tmp/edge-tts-venv/bin/edge-tts',
  'edge-tts',
].filter(Boolean);

function edgeBin() {
  return (
    EDGE_CANDIDATES.find((p) => {
      try {
        fs.accessSync(p, fs.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }) ?? null
  );
}

/** True if the buffer looks like MPEG audio (ID3 tag or 0xFF sync). */
function isAudio(buf) {
  if (!buf || buf.length < 500) return false;
  if (buf.subarray(0, 3).toString() === 'ID3') return true;
  return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
}

/** Synthesize with edge-tts; throws on any failure (never returns bad audio). */
async function fetchEdge(edgeVoice, text) {
  const bin = edgeBin();
  if (!bin) throw new Error('edge-tts binary not found');
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tts-'));
  const out = path.join(dir, 'audio.mp3');
  try {
    await new Promise((resolve, reject) => {
      execFile(
        bin,
        ['--voice', edgeVoice, '--text', text, '--write-media', out],
        { timeout: 20000 },
        (err) => (err ? reject(err) : resolve())
      );
    });
    const buf = await fs.promises.readFile(out);
    if (!isAudio(buf)) throw new Error('edge-tts produced invalid audio');
    return buf;
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true });
  }
}

/** Synthesize with edge-tts, retrying once: Microsoft occasionally 403s
 * or times out transiently, and a retry almost always succeeds. */
async function fetchEdgeRetry(edgeVoice, text, attempts = 2) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetchEdge(edgeVoice, text);
    } catch (err) {
      lastErr = err;
      if (i + 1 < attempts) await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
  throw lastErr;
}

/** Fetch one natural Google TTS voice. */
async function fetchGoogle(tl, text) {
  const url = `${GOOGLE}?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (spelling-practice-local tts-cache)' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Google TTS ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!isAudio(buf)) throw new Error('Google TTS produced invalid audio');
  return buf;
}

/** Cache key: voice requests are namespaced per voice, tl requests per language. */
function cacheKey(text, tl, voice) {
  return voice ? `v:${voice.id}` : `l:${tl}`;
}

/**
 * TTS proxy with Redis cache.
 *
 * GET /api/v1/voices                         -> curated natural voice list
 * GET /api/v1/tts?q=<text>[&tl=en][&voice=id]
 *
 * - Cache hit  -> 200, X-Cache: HIT
 * - Cache miss -> synthesize, store in Redis, 200, X-Cache: MISS
 * - Unknown voice -> falls back to the default voice
 * - Upstream failure -> 502 (invalid audio is never cached)
 */
export function createTtsRouter() {
  const router = Router();

  router.get('/voices', (req, res) => {
    res.json({
      data: TTS_VOICES.map(({ id, region, label }) => ({ id, region, label })),
      default: DEFAULT_VOICE_ID,
    });
  });

  router.get('/tts', async (req, res) => {
    const text = String(req.query.q ?? '').slice(0, MAX_TEXT);
    const tl = String(req.query.tl ?? 'en');

    if (!text.trim()) {
      return res
        .status(400)
        .json({ error: { code: 'bad_request', message: 'Missing ?q= text' } });
    }
    if (!LANG_RE.test(tl)) {
      return res
        .status(400)
        .json({ error: { code: 'bad_request', message: 'Invalid tl' } });
    }

    // Resolve voice (unknown/absent -> default).
    let voice = null;
    if (req.query.voice) {
      voice = TTS_VOICES.find((v) => v.id === req.query.voice) ?? null;
      if (!voice) voice = TTS_VOICES.find((v) => v.id === DEFAULT_VOICE_ID);
    }

    const headers = {
      // Long-lived in browser + CDN: content is immutable per (voice|tl, text).
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
    };

    // 1. Try the Redis cache.
    const cached = await cacheGet(cacheKey(text, tl, voice), text);
    if (cached) {
      res.set(headers).set('X-Cache', 'HIT').type('audio/mpeg');
      return res.send(cached);
    }

    // 2. Synthesize / fetch upstream. A valid request must never hard-fail:
    // if the requested voice's source errors, fall back to the Google voice.
    let audio;
    try {
      if (voice) {
        try {
          audio =
            voice.source === 'edge'
              ? await fetchEdgeRetry(voice.edge, text)
              : await fetchGoogle(voice.tl ?? 'en', text);
        } catch (voiceErr) {
          console.warn('[tts] voice source failed, using Google fallback:', voiceErr.message);
          audio = await fetchGoogle('en', text);
        }
      } else {
        audio = await fetchGoogle(tl, text);
      }
    } catch (err) {
      console.warn('[tts] upstream failed:', err.message);
      return res
        .status(502)
        .json({ error: { code: 'tts_unavailable', message: 'TTS upstream unreachable' } });
    }

    // 3. Store for next time (await keeps tests deterministic).
    await cacheSet(cacheKey(text, tl, voice), text, audio);

    res.set(headers).set('X-Cache', cacheEnabled() ? 'MISS' : 'BYPASS').type('audio/mpeg');
    return res.send(audio);
  });

  return router;
}