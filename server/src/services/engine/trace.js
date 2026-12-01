/** What the AI did in a job, for the person to read and for debugging. */
import fs from 'node:fs/promises';
import path from 'node:path';

const shorten = (value, max) => { const text = typeof value === 'string' ? value : JSON.stringify(value) || ''; return text.length > max ? `${text.slice(0, max)}…` : text; };
export const TRACE_FILE = 'ai-trace.json';

export function createTrace() {
  const started = Date.now(), steps = [], materials = [];
  return {
    steps, materials,
    step(phase, tool, args, result, ms = 0) { steps.push({ at: Math.round((Date.now() - started) / 100) / 10, phase, tool, args: shorten(args, 400), result: shorten(result, 500), ms }); },
    material(entry) { if (!materials.some(item => item.id === entry.id)) materials.push(entry); },
    /** The full trace stays with the version; only a summary goes to the database. */
    async save(dir, extra) { await fs.writeFile(path.join(dir, TRACE_FILE), JSON.stringify({ ...extra, materials, steps }, null, 1)); },
    summary: ({ tokens, problems = [] } = {}) => ({
      seconds: Math.round((Date.now() - started) / 1000), tokens,
      steps: steps.map(({ phase, tool, args }) => ({ phase, tool, args: shorten(args, 120) })).slice(0, 60),
      materials: materials.slice(0, 60).map(({ name, origin, reason }) => ({ name, origin, ...(reason ? { reason } : {}) })),
      problems: problems.map(item => item.message).slice(0, 10),
    }),
  };
}
