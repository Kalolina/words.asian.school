const BASE = '/api/v1';

async function getJson(path) {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`API error ${res.status}`);
  const body = await res.json();
  return body.data;
}

export const fetchActivities = () => getJson('/activities');

/** @param level 1..5 filters to words of (level+2) letters; omit for all. */
export const fetchActivity = (id, level) =>
  getJson(`/activities/${id}${level ? `?level=${encodeURIComponent(level)}` : ''}`);