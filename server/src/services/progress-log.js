/** The progress of a job: what runs now, since when, and what was done before. */
const KEPT = 40;

export function nextProgress(stored, { step, message, pct }, now = Date.now()) {
  let previous = null;
  try { previous = JSON.parse(stored || 'null'); } catch {}
  const log = previous?.log || [];
  // The same message again only moves the bar.
  if (previous?.at && previous.message === message) return { ...previous, step, pct };
  const done = previous?.at ? [...log, { message: previous.message, seconds: Math.max(0, Math.round((now - previous.at) / 1000)) }].slice(-KEPT) : log;
  return { step, message, pct, at: now, started: previous?.started || now, log: done };
}
