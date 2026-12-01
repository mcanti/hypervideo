/** An adjustment made with tools: the composition is edited, never written anew. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { materializeVersionAssets, resolveMentions } from '../version-pipeline.js';
import { normalizeCompositionDuration, readCompositionDuration } from '../composition-duration.js';
import { repairComposition } from '../composition-repair.js';
import { createSession, stockPolicy } from './tools.js';
import { editComposition } from './editor.js';

/**
 * Apply `version.instruction` to the composition in `engine.workDir`, a copy of
 * the parent's. Returns the version with its new materials, the problems that
 * remain, the model's summary and whether anything changed.
 */
export async function adjustWithTools({ engine, original, version, parentVersion, orientation, recap, job, onProgress }) {
  const file = path.join(engine.workDir, 'index.html');
  await fs.writeFile(file, original, 'utf8');
  const assets = await materializeVersionAssets(version, engine.workDir);
  const session = await createSession({ version, workDir: engine.workDir, orientation, policy: stockPolicy(version.instruction, { recap }), trace: job.trace, onProgress });
  const attached = assets.filter(asset => !parentVersion.assets?.some(item => item.id === asset.id));
  const context = [`Original brief of the video:\n${resolveMentions(parentVersion.prompt, assets)}`,
    attached.length ? `Materials the person attached to this request:\n${attached.map(asset => `- ${asset.name} (${asset.kind}): ${asset.path}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
  const length = readCompositionDuration(original);
  const result = await editComposition({ engine, session, request: resolveMentions(version.instruction, assets), context, preserve: true,
    settle: html => repairComposition(normalizeCompositionDuration(html, undefined, length)), threeMode: version.settings?.threeD, phase: 'adjust', ...job, onProgress });
  return { ...result, version: session.version, changed: result.edits > 0 };
}
