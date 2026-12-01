/**
 * Before a video is written: the scenes, their texts and materials, decided with
 * tools and checked by code. Only what the plan names joins the video.
 */
import { SKILLS, threeMode } from '../three-skills.js';
import { runTools } from './runner.js';
import { describeCall } from './trace.js';
import { engineModels, userInput } from './gemini.js';

const TURNS = 8, MAX_SCENES = 20, MAX_BRIEF = 60000;
const RULES = `You plan a short video (animated HTML motion graphics with optional footage and images) that another model will then write exactly as you planned it. Decide the scenes, their durations, the exact on-screen text, which materials each scene shows and how, and whether real 3D is needed.
- Follow the request precisely: counts, order, which materials, which scenes have no text. When it asks for an exact number of materials in a scene, list exactly that many for it and record the number in exact_counts.
- Materials: use only ids returned by the tools or listed below. Choose by name; when the choice depends on what a picture shows, look with view_materials first. Use a material only where it helps; a video does not have to use them all.
- New footage: search_stock only when it is allowed and clearly makes the video better or the request asks for it. Look at the pictures before choosing and take only what fits.
- Facts: say only what the request and the materials say. Do not invent offers, prices, anything free, durations, deadlines, guarantees, availability, dates, editions, results, figures, testimonials or features.
- "text" is the complete list of what a scene shows in words, including every label, button and caption; the writer may add nothing. Leave out decorative captions, scene numbers and status lines.
- Language: on-screen text is in the language the request asks for; if it names none, in the language it is written in.
- Scene durations add up to the video's duration. Describe each scene's look and motion concretely and make the scenes differ from one another.
- End by calling submit_plan. If it answers with an error, correct the plan and submit it again.`;

const SURPRISE_RULES = `This is a "surprise me" request: first work out what the current video must achieve, for whom and which action it asks for. Then plan ONE considerably better alternative with a clearly different creative approach (concept or hook, narrative, visual language, layout, pacing, copy); a polish is not enough. Keep facts, names, web addresses, numbers, offers, legal references, the call to action, the language, the duration and the format.
Give in submit_plan: concept (short title), intent (one sentence), changes (two or three sentences on what differs and why) in Romanian; brief: the complete new brief in the language of the current one, scene by scene with timings, without material ids.`;

const string = description => ({ type: 'string', ...(description ? { description } : {}) });
const ids = description => ({ type: 'array', items: { type: 'string' }, description });

function planSchema({ surprise, narration }) {
  return { type: 'object', required: ['scenes', 'use_3d', ...(surprise ? ['concept', 'intent', 'changes', 'brief', ...(narration ? ['narration'] : [])] : [])], properties: {
    scenes: { type: 'array', items: { type: 'object', required: ['duration', 'visual', 'text', 'materials'], properties: {
      title: string(), duration: { type: 'number', description: 'seconds' }, visual: string('layout, imagery and motion'),
      text: ids('every piece of on-screen text, exactly as it will appear'), text_free: { type: 'boolean', description: 'true when the request wants no text in this scene' },
      materials: ids('ids of the images and videos this scene shows'), why: string('why these materials, in the language of the request') } } },
    audio: ids('ids of music or sound effects to play'),
    exact_counts: { type: 'array', items: { type: 'object', required: ['scene', 'count'], properties: { scene: { type: 'integer', description: '1 = first' }, count: { type: 'integer' } } } },
    use_3d: { type: 'boolean' },
    three_skills: { type: 'array', items: { type: 'string', enum: Object.keys(SKILLS) } },
    ...(surprise ? { concept: string(), intent: string(), changes: string(), brief: string(), ...(narration ? { narration: string('voiceover in the language of the video, only words to be spoken') } : {}) } : {}),
  } };
}

// Large numbers, shares and prices are claims; small ones may count steps or scenes.
const CLAIM = /\d+(?:[.,]\d+)?\s*(?:%|€|\$|lei\b|ron\b|eur\b)|\d{2,}/gi;
const PROMISE = /(?<!\p{L})(garant|guarant|gratui|gratis|nelimitat|unlimited|free(?!\p{L}))\p{L}*/giu;
const squeezed = value => value.replace(/\s+/g, '').toLowerCase();

/** Figures and promises in `text` that the request never mentions. */
export function inventedClaims(text, request) {
  const asked = squeezed(request);
  return [...[...String(text).matchAll(CLAIM)].map(match => [match[0], match[0]]), ...[...String(text).matchAll(PROMISE)].map(match => [match[0], match[1]])]
    .filter(([, stem]) => !asked.includes(squeezed(stem))).map(([claim]) => claim);
}

/** What is wrong with a submitted plan, apart from downloading what it names. */
function planErrors(plan, { session, duration, required, request }) {
  const errors = [], { scenes } = plan;
  if (!scenes.length || scenes.length > MAX_SCENES) return [`Give between 1 and ${MAX_SCENES} scenes.`];
  const sum = scenes.reduce((total, scene) => total + scene.duration, 0);
  if (scenes.some(scene => !(scene.duration > 0))) errors.push('Every scene needs a positive duration.');
  else if (Math.abs(sum - duration) > 0.5) errors.push(`The scene durations add up to ${Math.round(sum * 100) / 100} s; they must add up to ${duration} s.`);
  const chosen = [...scenes.flatMap(scene => scene.materials), ...(plan.audio || [])];
  try { session.known(chosen); } catch (err) { return [...errors, err.message]; }
  for (const [index, scene] of scenes.entries()) {
    if (scene.text_free && scene.text.some(text => text.trim())) errors.push(`Scene ${index + 1} is text free but lists text.`);
    const invented = scene.text.flatMap(text => inventedClaims(text, request));
    if (invented.length) errors.push(`Scene ${index + 1} shows figures or promises the request does not give (${invented.join(', ')}). Remove them; do not replace them with other claims.`);
    const sound = scene.materials.filter(id => session.kind(id) === 'audio');
    if (sound.length) errors.push(`Scene ${index + 1} lists sounds (${sound.join(', ')}) as pictures; put them in "audio".`);
  }
  const silent = (plan.audio || []).filter(id => session.kind(id) !== 'audio');
  if (silent.length) errors.push(`"audio" may only list sounds, not ${silent.join(', ')}.`);
  for (const { scene, count } of plan.exact_counts || []) {
    const listed = new Set(scenes[scene - 1]?.materials || []).size;
    if (listed !== count) errors.push(`Scene ${scene} must show exactly ${count} materials, but lists ${listed}.`);
  }
  const left = required.filter(id => !chosen.includes(id));
  if (left.length) errors.push(`These materials must appear in the video: ${left.join(', ')}.`);
  return errors;
}

/** On the last turn the plan is taken as far as it can be used. */
function salvage(plan, { session, duration, request }) {
  const scenes = plan.scenes.slice(0, MAX_SCENES);
  const lengths = scenes.map(scene => scene.duration > 0 ? scene.duration : 1), sum = lengths.reduce((a, b) => a + b, 0);
  const usable = (id, sound) => { try { session.known([id]); } catch { return false; } return (session.kind(id) === 'audio') === sound; };
  return { ...plan, audio: (plan.audio || []).filter(id => usable(id, true)),
    scenes: scenes.map((scene, index) => ({ ...scene, duration: Math.round(lengths[index] * duration / sum * 1000) / 1000,
      text: scene.text_free ? [] : scene.text.filter(text => !inventedClaims(text, request).length), materials: scene.materials.filter(id => usable(id, false)) })) };
}

/**
 * Plan a video. `required` are material ids that must appear. Returns the plan
 * with the assets (and their paths) of every scene; `session.version` then holds
 * them. `surprise` asks for a new concept and brief.
 */
export async function planVideo({ session, request, duration, threeD = 'auto', required = [], surprise = false, narration = false, job, onProgress }) {
  const mode = threeMode(threeD);
  let failedDownloads = 0, notes = [];
  const submit = {
    description: 'Give the final plan. It is checked, and the chosen new footage is downloaded.',
    parameters: planSchema({ surprise, narration }),
    run: async (input, turn) => {
      if (!input.scenes.length) throw new Error('Give at least one scene.');
      let plan = input;
      const errors = planErrors(plan, { session, duration, required, request });
      if (surprise && !(plan.concept?.trim() && plan.brief?.trim())) errors.push('Give the concept and the complete new brief.');
      if (errors.length) {
        if (!turn?.last || (surprise && !plan.brief?.trim())) {
          await onProgress?.(`↩️ Plan de refăcut: ${errors[0]}`);
          throw new Error(errors.join(' '));
        }
        plan = salvage(plan, { session, duration, request });
        notes = errors;
      }
      const entries = new Map();
      // One at a time, so a file that cannot be had leaves the others usable.
      for (const [id, why] of [...plan.scenes.flatMap(scene => scene.materials.map(id => [id, scene.why])), ...(plan.audio || []).map(id => [id, ''])]) {
        if (entries.has(id)) continue;
        try { entries.set(id, (await session.add([id], why))[0]); }
        catch (err) {
          // One new plan is asked for; after that the video goes on without the file.
          if (!failedDownloads++ && !turn?.last) throw new Error(`${id} cannot be used: ${err.message} Choose something else and submit the plan again.`);
          notes.push(`Un material ales nu a putut fi adăugat: ${err.message}`);
        }
      }
      const assets = list => [...new Set(list)].map(id => entries.get(id)).filter(Boolean).map(entry => ({ ...entry.asset, path: entry.path }));
      const use3d = mode === 'on' || (mode === 'auto' && plan.use_3d === true);
      const done = {
        scenes: plan.scenes.map(scene => ({ title: String(scene.title || '').slice(0, 150), duration: scene.duration, visual: scene.visual.slice(0, 1500),
          text: scene.text_free ? [] : scene.text.map(text => text.trim()).filter(Boolean), textFree: !!scene.text_free, assets: assets(scene.materials) })),
        audio: assets(plan.audio || []),
        use3d, skills: use3d ? ['fundamentals', ...new Set((plan.three_skills || []).filter(name => name !== 'fundamentals'))].slice(0, 3) : [],
        notes,
        ...(surprise ? { concept: plan.concept.trim().slice(0, 150), intent: String(plan.intent || '').slice(0, 600), changes: String(plan.changes || '').slice(0, 1200),
          brief: plan.brief.trim().slice(0, MAX_BRIEF), narration: narration ? String(plan.narration || '').trim().slice(0, 3000) : '' } : {}),
      };
      if (job.trace) job.trace.plan = { ...done, scenes: done.scenes.map(scene => ({ ...scene, assets: scene.assets.map(asset => asset.name) })), audio: done.audio.map(asset => asset.name) };
      await onProgress?.(`✅ Plan acceptat: ${done.scenes.length} scene, ${planAssets(done).length} materiale`);
      return { text: 'Plan accepted.', done };
    },
  };
  // With nothing to look for there is nothing to decide but the plan itself.
  const looking = session.count() || session.searchAllowed ? session.tools : {};
  const three = mode === 'off' ? 'Real 3D is turned off.' : mode === 'on' ? 'The person asked for real 3D (Three.js): plan it.' : 'Use real 3D only if the request calls for it.';
  const text = `${request}\n\n---\nDuration: exactly ${duration} seconds. ${three}\n\n${session.overview()}\n${session.stockNote()}${required.length ? `\nThese materials must appear in the video: ${required.join(', ')}.` : ''}`;
  const { value } = await runTools({ phase: 'plan', model: engineModels().planner, system: surprise ? `${RULES}\n\n${SURPRISE_RULES}` : RULES, input: [userInput(text)],
    tools: { ...looking, submit_plan: submit }, finish: 'submit_plan', maxTurns: TURNS, ...job, timeoutMs: 180_000,
    onTurn: turn => onProgress?.(turn === 1 ? `🗺️ AI (${engineModels().planner}) planifică scenele...` : `🤔 AI continuă planificarea (pasul ${turn})...`),
    onCall: (name, args) => { const message = describeCall(name, args); return message ? onProgress?.(message) : undefined; } });
  return value;
}

/** Every asset a plan puts in the video. */
export const planAssets = plan => [...new Map([...plan.scenes.flatMap(scene => scene.assets), ...plan.audio].map(asset => [asset.id, asset])).values()];

/** The plan, as instructions for the model that writes the composition. */
export function planSection(plan) {
  let start = 0;
  const scenes = plan.scenes.map((scene, index) => {
    const from = Math.round(start * 1000) / 1000;
    start += scene.duration;
    return [`### Scene ${index + 1}: id "scene-${index}", data-start="${from}", data-duration="${scene.duration}"${scene.title ? ` — ${scene.title}` : ''}`,
      `Look and motion: ${scene.visual}`,
      scene.textFree ? 'NO TEXT AT ALL in this scene: no headline, label, number, counter or letter in any element or drawing.'
        : scene.text.length ? `On-screen text, exactly these strings and nothing else (no other label, number, date or caption, even as decoration):\n${scene.text.map(text => `- ${JSON.stringify(text)}`).join('\n')}` : 'On-screen text: none. Add no words, labels or numbers.',
      scene.assets.length ? `Materials, every one clearly visible:\n${scene.assets.map(asset => `- ${asset.name} (${asset.kind}): ${asset.path}`).join('\n')}` : 'No materials.'].join('\n');
  });
  const sound = plan.audio.length ? `\n\nSound:\n${plan.audio.map(asset => `- ${asset.name}: ${asset.path}`).join('\n')}` : '';
  return `## Approved plan — follow it exactly\nThe video has exactly ${plan.scenes.length} scenes, in this order. It overrides the brief where they differ. Use no media file that is not listed here.\n\n${scenes.join('\n\n')}${sound}`;
}
