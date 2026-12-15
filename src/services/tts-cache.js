import { createClient } from 'redis';

/**
 * Redis-backed cache for TTS audio.
 * Degrades gracefully: if Redis is unavailable the app keeps working
 * (every request just goes upstream).
 */

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const TTL_SECONDS = 60 * 60 * 24 * 90; // 90 days — audio for a fixed phrase never changes

let client = null;
let connected = false;

export async function connectTtsCache() {
  client = createClient({ url: REDIS_URL });
  client.on('error', (err) => {
    connected = false;
    console.warn('[tts-cache] redis error:', err.message);
  });
  try {
    await client.connect();
    connected = true;
    console.log('[tts-cache] redis connected');
  } catch (err) {
    connected = false;
    console.warn(`[tts-cache] redis unavailable (${err.message}) — caching disabled`);
  }
}

export function cacheEnabled() {
  return connected;
}

function keyFor(lang, text) {
  return `tts:v1:${lang}:${text}`;
}

/** Returns Buffer or null. Values are stored base64 (the client decodes to UTF-8 strings, which would corrupt binary). */
export async function cacheGet(lang, text) {
  if (!connected) return null;
  try {
    const value = await client.get(keyFor(lang, text));
    if (!value) return null;
    return Buffer.from(value, 'base64');
  } catch (err) {
    console.warn('[tts-cache] GET failed:', err.message);
    return null;
  }
}

export async function cacheSet(lang, text, buffer) {
  if (!connected) return;
  try {
    await client.set(keyFor(lang, text), buffer.toString('base64'), { EX: TTL_SECONDS });
  } catch (err) {
    console.warn('[tts-cache] SET failed:', err.message);
  }
}

export async function cachePing() {
  if (!connected) return false;
  try {
    return (await client.ping()) === 'PONG';
  } catch {
    return false;
  }
}

export async function closeTtsCache() {
  try {
    await client?.quit();
  } catch {
    /* ignore */
  }
}