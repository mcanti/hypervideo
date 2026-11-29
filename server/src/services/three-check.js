/**
 * LLM-written 3D code can fail silently and leave an empty frame, which lint
 * does not see. Check it against the rules and in a browser, and let the model
 * correct it once.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { adjustComposition } from './composition-adjust.js';
import { repairComposition } from './composition-repair.js';
import { normalizeCompositionDuration, readCompositionDuration } from './composition-duration.js';
import { scriptsOf, usesThree, THREE_MODULE, THREE_VERSION } from './three-skills.js';

const RULES = [
  [/\brequestAnimationFrame\b|\bsetAnimationLoop\b/, 'Remove the animation loop (requestAnimationFrame / setAnimationLoop); draw only in the "hf-seek" listener.'],
  [/\bTHREE\.(?:Clock|Timer)\b|\bnew\s+(?:Clock|Timer)\s*\(|\bDate\.now\b|\bperformance\.now\b/, 'Do not read a clock; compute everything from the "hf-seek" time.'],
  [/\bsetTimeout\b|\bsetInterval\b/, 'Remove setTimeout/setInterval; nothing may depend on real time.'],
  [/\bMath\.random\b/, 'Replace Math.random() with a seeded generator.'],
  [/\bWebGPURenderer\b|['"]three\/(?:webgpu|tsl)['"]/, 'Use WebGLRenderer only.'],
  [/\binnerWidth\b|\binnerHeight\b|\bdevicePixelRatio\b/, 'Use the fixed composition size and pixel ratio 1, not the window.'],
];

const withoutComments = code => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');

/** Rule violations that can be seen in the source. */
export function staticProblems(html) {
  if (!usesThree(html)) return [];
  const scripts = scriptsOf(html);
  const code = scripts.filter(script => !/importmap|json/i.test(script.attrs)).map(script => withoutComments(script.code)).join('\n');
  const problems = RULES.filter(([pattern]) => pattern.test(code)).map(([, message]) => message);
  const otherVersion = [...html.matchAll(/three@(\d+(?:\.\d+)*)/g)].some(match => match[1] !== THREE_VERSION);
  if (otherVersion || !scripts.some(script => /importmap/i.test(script.attrs) && script.code.includes(THREE_MODULE))) {
    problems.push(`Load Three.js only through the import map pointing to ${THREE_MODULE} (and three/addons/ of the same version).`);
  }
  if (!/['"`]hf-seek['"`]/.test(code)) problems.push('Add window.addEventListener("hf-seek", event => renderAt(event.detail.time)) and draw there.');
  return problems;
}

/**
 * Check a 3D composition and correct it once if needed. Returns the problems
 * that remain; the correction is kept only when it leaves fewer of them.
 */
export async function verifyThree({ engine, prompt, assets = [], onStart, onFix }) {
  const file = path.join(engine.workDir, 'index.html');
  const original = await fs.readFile(file, 'utf8');
  if (!usesThree(original)) return [];
  await onStart?.();
  const inspect = async html => [...staticProblems(html), ...await engine.check()];
  const problems = await inspect(original);
  if (!problems.length) return [];
  await onFix?.(problems);
  try {
    const revised = await adjustComposition({ html: original, prompt, assets, threeMode: 'on',
      instruction: `The 3D (Three.js) code has the problems listed below. Fix them and change nothing else: keep the design, texts, scene timing, media and audio.\n- ${problems.join('\n- ')}` });
    // A "fix" that drops the 3D is not one.
    if (usesThree(revised)) {
      await fs.writeFile(file, repairComposition(normalizeCompositionDuration(revised, undefined, readCompositionDuration(original))));
      const remaining = await inspect(await fs.readFile(file, 'utf8'));
      if (remaining.length < problems.length) return remaining;
    }
  } catch (err) {
    console.warn('[three] the correction failed:', err.message);
  }
  await fs.writeFile(file, original);
  return problems;
}
