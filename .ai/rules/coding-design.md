# Coding & Design Rules

Project: local Wordwall-style embed ("Spell the word" — CVC Words Practice P1-P3)
Reference: https://wordwall.net/embed/570b725764f241b1b24d56bbb1d3e9a9

## Architecture

- **Modular extension pattern**: every game/activity is data, not code.
  Activities live in `src/data/activities.json` and are served via a
  versioned JSON API. The frontend renders any activity whose
  `template` it recognises (`spelling` today, more later).
- **Separation of concerns**:
  - `server.js` — thin entry point (port, graceful shutdown).
  - `src/app.js` — Express app factory (middleware, static, routes).
  - `src/routes/` — API routers; never touch the DOM or files directly.
  - `src/services/` — data access (load + validate activities).
  - `public/` — static frontend only; talks to the API over `fetch`.

## API design

- REST, JSON only, prefixed with `/api/v1`.
- Collection first, then item: `GET /activities`, `GET /activities/:id`.
- Activities are addressed by their 32-char id (the Wordwall embed hash),
  so old links keep working.
- Errors return `{ "error": { "code": "...", "message": "..." } }`
  with a proper HTTP status.
- Cache headers: JSON read-only endpoints are cacheable; HTML/static
  assets are versioned by filename or disabled in dev.

## Frontend

- Vanilla ES modules, no build step, no framework. Progressive
  enhancement: the game must work with mouse, touch, and physical keyboard.
- Game logic (modules under `public/js/`) is pure where possible; DOM
  access is confined to render/input layers.
- Content is never hard-coded in HTML — always fetched from the API.

## General

- Node >= 20, ESM (`"type": "module"`), `const`/`let` only, no `var`.
- Fail fast at startup: missing data files must throw immediately,
  not on first request.
- Port via `PORT` env var, default `3000`.
- Keep it dependency-light: only `express` as a runtime dependency.