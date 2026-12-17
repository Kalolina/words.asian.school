import { Router } from 'express';
import { getActivities, getActivityById } from '../services/activities.js';

/**
 * Activities API.
 *
 * GET /api/v1/activities                -> list (id, title, template only)
 * GET /api/v1/activities/:id            -> full activity payload
 * GET /api/v1/activities/:id?level=N    -> only words of N+2 letters (N = 1..6)
 * GET /api/v1/activities/:id/words      -> word list page data (level, word,
 *                                          emoji, English definition, Thai)
 */
export function createApiRouter() {
  const router = Router();

  router.get('/activities', (req, res) => {
    const list = getActivities().map(({ id, title, description, template, roundCount }) => ({
      id,
      title,
      description,
      template,
      roundCount,
    }));
    res.json({ data: list });
  });

  router.get('/activities/:id', (req, res) => {
    const activity = getActivityById(req.params.id);
    if (!activity) {
      return res
        .status(404)
        .json({ error: { code: 'not_found', message: 'Activity not found' } });
    }
    const level = Number(req.query.level);
    let rounds = activity.rounds;
    let usedLevel = null;
    if (Number.isInteger(level) && level >= 1 && level <= 6) {
      usedLevel = level;
      rounds = rounds.filter((r) => r.word.length === level + 2);
    }
    res.json({ data: { ...activity, rounds, level: usedLevel } });
  });

  /**
   * Full word list for the vocabulary reference page (/words.html).
   * Level is derived from word length (level N = N+2 letters), clamped to
   * 1..6; sorted by level, then alphabetically.
   */
  router.get('/activities/:id/words', (req, res) => {
    const activity = getActivityById(req.params.id);
    if (!activity) {
      return res
        .status(404)
        .json({ error: { code: 'not_found', message: 'Activity not found' } });
    }
    const words = activity.rounds
      .map((r) => ({
        word: r.word,
        emoji: r.emoji ?? '',
        image: r.image ?? null,
        hint: r.hint ?? '',
        thai: r.thai ?? null,
        level: Math.min(6, Math.max(1, r.word.length - 2)),
      }))
      .sort((a, b) => a.level - b.level || a.word.localeCompare(b.word));
    res.json({ data: words });
  });

  return router;
}