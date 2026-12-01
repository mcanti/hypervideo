/** A new concept for an existing video, planned with tools. */
import { keepKnownMentions } from '../creative.js';
import { createSession, stockPolicy } from './tools.js';
import { planVideo } from './planner.js';

/** The new brief with its valid references, followed by the materials that joined for it. */
export function briefWithMaterials(brief, existing, added) {
  const clean = keepKnownMentions(brief, existing);
  if (!added.length) return clean;
  return `${clean}\n\nMateriale noi (folosește-le în scenele indicate):\n${added.map(({ asset, purpose }) => `- @[${asset.name.replace(/[[\]]/g, '')}](${asset.id}) (${asset.kind}): ${purpose}`).join('\n')}`;
}

/**
 * Plan a clearly different version of the video in `composition` (its scenes and
 * format). Returns the plan, the version with its materials and those the plan
 * added to it.
 */
export async function planSurpriseWithTools({ version, brief, composition, duration, narration, recap, threeD, job, onProgress }) {
  const orientation = composition.width > composition.height ? 'landscape' : composition.width < composition.height ? 'portrait' : 'square';
  const session = await createSession({ version, orientation, policy: stockPolicy(version.prompt, { recap }), trace: job.trace, onProgress });
  const before = new Set(version.assets.map(asset => asset.id));
  const shown = composition.scenes.map((scene, index) => `${index + 1}. (${scene.duration}s) ${scene.texts.map(text => text.value).join(' | ')}`).join('\n') || '(unavailable)';
  const voice = narration ? `Voiceover: yes; at most ${Math.max(8, Math.round(duration * 1.7))} words.` : 'Voiceover: no.';
  await onProgress?.('✨ Caut un concept nou...');
  const plan = await planVideo({ session, duration, threeD, surprise: true, narration, job, onProgress,
    request: `Format: ${composition.width}x${composition.height}. ${voice}\n\nCurrent brief:\n${brief}\n\nOn-screen text of the current video, scene by scene:\n${shown}` });
  const added = plan.scenes.flatMap(scene => scene.assets.map(asset => ({ asset, purpose: scene.title || scene.visual.slice(0, 200) })))
    .filter((entry, index, all) => !before.has(entry.asset.id) && all.findIndex(other => other.asset.id === entry.asset.id) === index);
  return { plan, version: session.version, added };
}
