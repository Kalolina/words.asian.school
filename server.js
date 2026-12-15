import { createApp } from './src/app.js';
import { loadActivities } from './src/services/activities.js';
import { connectTtsCache, closeTtsCache } from './src/services/tts-cache.js';

const PORT = Number(process.env.PORT) || 3000;

// Fail fast: validate data at startup, not on first request.
const activities = loadActivities();

const app = createApp({ activities });

await connectTtsCache();

const server = app.listen(PORT, () => {
  console.log(`[wordwall-local] listening on http://localhost:${PORT}`);
  console.log(`[wordwall-local] ${activities.length} active loaded`);
});

async function shutdown(signal) {
  console.log(`[wordwall-local] ${signal} received, shutting down`);
  server.close(async () => {
    await closeTtsCache();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', (s) => shutdown(s));
process.on('SIGTERM', (s) => shutdown(s));