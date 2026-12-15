import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiRouter } from './routes/api.js';
import { createTtsRouter } from './routes/tts.js';
import { cachePing } from './services/tts-cache.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ activities }) {
  const app = express();
  app.disable('x-powered-by');

  app.use(express.json());

  // Security-ish headers (no external CDN needed — everything is local).
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  // API
  app.use('/api/v1', createApiRouter({ activities }));
  app.use('/api/v1', createTtsRouter());

  // Health (includes cache status)
  app.get('/healthz', async (req, res) => {
    const cache = await cachePing();
    res.json({ ok: true, cache: cache ? 'up' : 'down' });
  });

  // Static frontend (embed shell)
  app.use(
    express.static(path.join(__dirname, '..', 'public'), {
      etag: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );

  // 404 JSON for unknown API routes
  app.use('/api', (req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'Unknown endpoint' } });
  });

  // Error handler
  app.use((err, req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: { code: 'internal', message: 'Internal server error' } });
  });

  return app;
}