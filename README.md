# Spelling Practice — Local Embed

A local, dependency-light classroom spelling game: **"Spell the word"**
(*CVC Words Practice P1-P3*) — drag or type letters to spell the answer.

## Run

```bash
npm install
npm start          # http://localhost:8011
# or, with auto-reload:
npm run dev
```

The app listens on port **8011** by default (matching production). Change
it with the `PORT` env var (e.g. `PORT=9000 npm start`).

## Structure

```
server.js                     entry point (port, graceful shutdown)
src/app.js                    express app factory
src/routes/api.js             /api/v1 routes
src/services/activities.js    data loading + validation
src/data/activities.json      activity content (the "games" as data)
public/                       static frontend (vanilla ES modules)
  js/main.js                  bootstrap + template registry
  js/api.js                   API client
  js/spelling.js              "spelling" game logic + rendering
.ai/rules/coding-design.md    project coding & design rules
```

## API

- `GET /api/v1/activities` — list activities
- `GET /api/v1/activities/:id` — full activity (id = 32-char hex hash)
- `GET /api/v1/tts?q=<text>&tl=en` — TTS audio (natural English voice), Redis-cached
- `GET /healthz` — liveness + cache status

## TTS cache (Redis)

The "Natural (online)" voice is served by our own proxy so audio is fetched
from the internet **once per phrase** and then served from Redis to every
student (90-day TTL, `X-Cache: HIT/MISS` header for debugging).

- Configure with `REDIS_URL` (default `redis://127.0.0.1:6379`)
- If Redis is down the app keeps working — responses are just uncached
  (`X-Cache: BYPASS`)

## Thai translations

Word meanings live in `src/data/thai.json` (`{ word: { word, desc } }`) and are
merged into the activity data by the generator. All 500 words are covered.

To translate new/updated words (or re-verify existing ones) with a local
**typhoon-translate1.5-4b** served by llama.cpp:

```bash
# one-off: build & run the model server (port 8787)
node scripts/translate-thai.mjs translate   # fill missing words
node scripts/translate-thai.mjs verify      # AI-check + fix existing entries
node scripts/translate-thai.mjs all
```

Always eyeball `verify` results — the 4B model occasionally "fixes" good
entries. A backup is written to `scripts/thai.json.bak`.

## Adding an activity

Edit `src/data/activities.json`, give it a new 32-char hex `id`, and open
`/?activity=<id>`. New game types plug in via `template` + the registry in
`public/js/main.js` (see `.ai/rules/coding-design.md`).