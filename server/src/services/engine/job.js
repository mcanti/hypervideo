/** What one AI job carries: its deadline, its consumption and its trace. */
import path from 'node:path';
import { projectDir } from '../studio-store.js';
import { createMeter } from './gemini.js';
import { createTrace } from './trace.js';

export const DEADLINE_MS = 9 * 60_000;

/** Which engine writes a kind of job: `ENGINE_ADJUST`, `ENGINE_GENERATE`, `ENGINE_SURPRISE`, or `ENGINE` for all. */
export const useTools = kind => (process.env[`ENGINE_${kind}`] || process.env.ENGINE || 'classic') === 'agent';

export function createJob({ deadline = Number(process.env.ENGINE_DEADLINE_MS) || DEADLINE_MS } = {}) {
  const meter = createMeter(), trace = createTrace();
  return {
    meter, trace, signal: AbortSignal.timeout(deadline),
    /** Keep the full trace with the version; returns the summary for the database. */
    async close(version, problems = []) {
      const summary = trace.summary({ tokens: meter.summary(), problems });
      try { await trace.save(path.join(projectDir(version.projectId), 'versions', version.id), { seconds: summary.seconds, tokens: summary.tokens, problems }); }
      catch (err) { console.warn('[engine] the trace could not be saved:', err.message); }
      return summary;
    },
  };
}
