/** A new video made with tools: plan, write, check and correct. */
import { materializeVersionAssets, resolveMentions } from '../version-pipeline.js';
import { normalizeCompositionDuration } from '../composition-duration.js';
import { repairComposition } from '../composition-repair.js';
import { createSession, stockPolicy } from './tools.js';
import { planVideo, planAssets } from './planner.js';
import { writeFromPlan } from './author.js';
import { editComposition } from './editor.js';
import { validateComposition, describeProblems } from './validate.js';

const orientationOf = (width, height) => !width || !height ? '' : width > height ? 'landscape' : width < height ? 'portrait' : 'square';

/**
 * Plan (unless `plan` is given) and write a composition. `required` are asset ids
 * that must appear; `exclude` those that may not be offered. Returns the HTML,
 * the version with the chosen materials, their files and what must hold.
 */
export async function composeWithTools({ version, prompt, options, workDir, plan = null, required = [], exclude = [], recap = false, job, onProgress }) {
  const duration = Math.min(Math.max(parseInt(options.duration, 10) || 10, 1), 120);
  if (!plan) {
    const session = await createSession({ version, orientation: orientationOf(options.width, options.height), policy: stockPolicy(version.prompt, { recap }), exclude, trace: job.trace, onProgress });
    const wanted = required.map(id => session.keyOf(id)).filter(Boolean);
    const context = [resolveMentions(prompt, version.assets),
      options.siteAssetIds?.length ? `These materials come from the brand's website; prefer them over invented mockups where they fit: ${options.siteAssetIds.map(id => session.keyOf(id)).filter(Boolean).join(', ')}.` : '',
      options.brandLogoRelPath ? 'The brand logo is available separately and may be shown without listing it.' : '',
      options.websiteName ? `Website/brand name: ${options.websiteName}.` : '',
      ...[['Target audience', options.audience], ['Visual style', options.creativeStyle], ['Goal and key message', options.creativeGoal], ['Art direction', options.direction]]
        .map(([label, value]) => value ? `${label}: ${String(value).slice(0, 1500)}` : '')].filter(Boolean).join('\n\n');
    plan = await planVideo({ session, request: context, duration, threeD: options.threeD, required: wanted, job, onProgress });
    version = session.version;
  }
  const assets = await materializeVersionAssets(version, workDir);
  const html = await writeFromPlan({ plan, prompt: resolveMentions(prompt, assets), options: { ...options, duration }, job, onProgress });
  const paths = planAssets(plan).map(asset => asset.path);
  const texts = [...plan.scenes.flatMap(scene => scene.text), options.websiteName].filter(Boolean);
  return { html, plan, version, assets, constraints: { required: paths, allowed: paths, textFree: plan.scenes.flatMap((scene, index) => scene.textFree ? [index] : []), texts, scenes: plan.scenes.length, duration } };
}

/** Check the written composition and have what is wrong corrected. Returns the problems that remain. */
export async function checkAndFix({ engine, constraints, plan, job, threeD, onProgress }) {
  await onProgress?.('🔍 Verific: lint, fișiere, materiale, texte, durată...');
  const { problems } = await validateComposition({ engine, ...constraints });
  job.trace.step('check', 'check', {}, problems.length ? describeProblems(problems) : 'All checks passed.');
  if (!problems.length) return [];
  await onProgress?.(`🛠️ Corectez ${problems.length === 1 ? 'o problemă' : `${problems.length} probleme`}: ${problems[0].message}`);
  const media = planAssets(plan).map(asset => `- ${asset.name} (${asset.kind}): ${asset.path}`).join('\n');
  try {
    const result = await editComposition({ engine, session: null, fix: true, phase: 'fix', constraints, threeMode: plan.use3d ? 'on' : threeD === 'on' ? 'on' : 'off',
      settle: html => repairComposition(normalizeCompositionDuration(html, constraints.duration)),
      context: media ? `The only media files of this video:\n${media}` : 'This video has no media files.',
      request: `Fix these problems and change nothing else:\n${describeProblems(problems)}`, ...job, onProgress });
    return result.problems.length <= problems.length ? result.problems : problems;
  } catch (err) {
    console.warn('[engine] the correction failed:', err.message);
    return problems;
  }
}
