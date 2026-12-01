/**
 * One round of correction for the one-shot engine: what the validator finds goes
 * back to the model, and the result is kept only if it has fewer problems.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { adjustComposition } from '../composition-adjust.js';
import { finalizeComposition, isCompleteComposition } from './finalize.js';
import { describeScenes } from '../scene-editor.js';
import { readCompositionDuration } from '../composition-duration.js';
import { validateComposition, describeProblems } from './validate.js';

export async function correctComposition({ engine, prompt, assets = [], onStart }) {
  const file = path.join(engine.workDir, 'index.html');
  const first = await validateComposition({ engine, runtime: false });
  if (!first.problems.length) return [];
  await onStart?.(first.problems);
  const original = await fs.readFile(file, 'utf8');
  try {
    const { width, height } = describeScenes(original);
    const revised = await adjustComposition({ html: original, prompt, assets, threeMode: 'off',
      instruction: `The composition has the problems listed below. Fix them and change nothing else: keep the design, texts, scene timing, media and audio.\n${describeProblems(first.problems)}` });
    if (!isCompleteComposition(revised)) return first.problems;
    await fs.writeFile(file, finalizeComposition(revised, { width, height, duration: readCompositionDuration(original) }));
    const second = await validateComposition({ engine, runtime: false });
    if (second.problems.length < first.problems.length) return second.problems;
  } catch (err) {
    console.warn('[repair] the correction failed:', err.message);
  }
  await fs.writeFile(file, original);
  return first.problems;
}
