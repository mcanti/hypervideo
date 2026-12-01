/**
 * The optional look at the finished picture: frames of every scene go to the
 * model, which corrects what only the eye can find.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { prepareComposition } from '../composition-prepare.js';
import { describeScenes } from '../scene-editor.js';
import { normalizeCompositionDuration, readCompositionDuration } from '../composition-duration.js';
import { repairComposition } from '../composition-repair.js';
import { editComposition } from './editor.js';
import { validateComposition } from './validate.js';

const MAX_FRAMES = 12;

const run = args => new Promise((resolve, reject) => execFile('npx', ['hyperframes', ...args], { timeout: 240_000, maxBuffer: 10 * 1024 * 1024 },
  (err, stdout, stderr) => err ? reject(new Error(String(stderr || stdout || err.message).slice(-400))) : resolve()));

/** One moment in each scene, late enough for its entrances to have finished. */
export function frameTimes(scenes) {
  const step = Math.max(1, scenes.length / MAX_FRAMES);
  return Array.from({ length: Math.min(MAX_FRAMES, scenes.length) }, (_, i) => scenes[Math.floor(i * step)])
    .map(scene => Math.round((scene.start + scene.duration * 0.75) * 100) / 100);
}

/** A sheet with those moments, taken from a copy so the version is left alone. */
export async function snapshotSheet(workDir, times) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'visual-'));
  try {
    const copy = path.join(dir, 'composition'), output = path.join(dir, 'frames');
    await fs.cp(workDir, copy, { recursive: true });
    await fs.writeFile(path.join(copy, 'index.html'), await prepareComposition(await fs.readFile(path.join(copy, 'index.html'), 'utf8')));
    await run(['snapshot', copy, '--at', times.join(','), '--no-end', '-o', output]);
    return await fs.readFile(path.join(output, 'contact-sheet.jpg'));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

const REQUEST = `Look at the attached frames of this video (one per scene, in order) and fix only clear visual defects: text that overlaps other text or is cut off, unreadable contrast, content outside the frame, pictures that are missing, badly cropped or hidden, and scenes that came out empty. Do not restyle what works, and do not change texts, timing or materials. If nothing is clearly wrong, call finish without changing anything.`;

/**
 * One round of correction from what the frames show. The result is kept only if
 * the checks are not worse for it. Returns the problems that remain.
 */
export async function visualCheck({ engine, constraints = {}, problems, threeMode = 'off', job, onProgress }) {
  const file = path.join(engine.workDir, 'index.html');
  const original = await fs.readFile(file, 'utf8');
  try {
    await onProgress?.('👀 Verific vizual cadrele...');
    const { scenes } = describeScenes(original);
    if (!scenes.length) return problems;
    const times = frameTimes(scenes);
    const sheet = await snapshotSheet(engine.workDir, times);
    const length = readCompositionDuration(original);
    const result = await editComposition({ engine, session: null, phase: 'visual', preserve: true, constraints, threeMode, images: [sheet],
      settle: html => repairComposition(normalizeCompositionDuration(html, undefined, length)),
      context: `The frames were taken at ${times.join(', ')} seconds.`, request: REQUEST, ...job, onProgress });
    job.trace.step('visual', 'visual_check', { frames: times.length }, result.edits ? result.summary : 'Nothing to correct.');
    if (!result.edits) return problems;
    const after = (await validateComposition({ engine, ...constraints })).problems;
    if (after.length <= problems.length) return after;
  } catch (err) {
    console.warn('[engine] the visual check failed:', err.message);
    job.trace.step('visual', 'visual_check', {}, `failed: ${err.message}`);
  }
  await fs.writeFile(file, original);
  return problems;
}
