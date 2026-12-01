/**
 * The model changes an existing composition with tools, in small edits, so what
 * it was not asked to change stays as it was. It finishes only when the code's
 * checks pass, or when its attempts run out.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseHtml, splice } from '../composition-html.js';
import { sceneElements } from '../composition-repair.js';
import { readCompositionDuration } from '../composition-duration.js';
import { describeScenes } from '../scene-editor.js';
import { threeEditGuide } from '../three-skills.js';
import { runTools } from './runner.js';
import { describeCall } from './trace.js';
import { engineModels, userInput } from './gemini.js';
import { finalizeComposition, isCompleteComposition } from './finalize.js';
import { validateComposition, describeProblems } from './validate.js';

const ATTEMPTS = 3, TURNS = 14;
const RULES = `You edit a HyperFrames video composition (one HTML document) with tools.
Structure that must stay valid:
- The root is <div id="root" data-composition-id="main" data-width data-height data-duration>. Every scene is a direct child <section id class="clip" data-start data-duration data-track-index style="position:absolute; inset:0; ...">; scenes follow one another and their durations add up to the root's.
- class="clip" is only on scenes. A <video> is a direct child of #root, just before its scene, with id, data-scene, muted, playsinline, loop, data-start and data-duration equal to the scene's, and data-track-index.
- All motion is in the paused GSAP timeline registered as window.__timelines["main"]. Entrances only (tl.from / tl.fromTo), no exit animations, no repeat: -1, no Math.random, no Date.now, no network access.
- Fonts are Google Fonts linked in <head>, with a generic fallback. Capitals with accents need line-height of at least 1.2.
- Use only media paths that are already in the document or that add_materials returned. Never invent a file name.
- Say only what the brief and materials say: no invented offers, figures or claims. If a scene must have no text, it contains no text element at all, not even small labels or counters.
How to work: make the smallest change that does what is asked. Prefer replace_text (an exact fragment that occurs once) and replace_scene; use rewrite_document only when the change touches most of the document. Keep data-edit-id attributes, animations, audio and subtitle blocks you were not asked to change. When you remove or rename elements, update the timeline that animates them.`;

const normalized = html => html.replace(/\s+data-edit-id="[^"]*"/g, '').replace(/\s+/g, ' ');
const scenesOf = html => new Map(sceneElements(parseHtml(html).elements).map(element => [element.attrs.id, normalized(html.slice(element.start, element.end))]));

/** Scenes that differ although the model did not say it changed them. */
export function untouchedScenes(before, after, changed) {
  const now = scenesOf(after);
  return [...scenesOf(before)].filter(([id, source]) => !changed.includes(id) && now.has(id) && now.get(id) !== source).map(([id]) => id)
    .concat([...scenesOf(before).keys()].filter(id => !changed.includes(id) && !now.has(id)));
}

/** The edit tools over the composition file. */
export function editTools(file, state) {
  const read = () => fs.readFile(file, 'utf8');
  const write = async html => {
    if (!isCompleteComposition(html)) throw new Error('The result would not be a complete composition; nothing was changed.');
    await fs.writeFile(file, html);
    state.edits++;
  };
  return {
    replace_text: {
      description: 'Replace one exact fragment of the document. The fragment must occur exactly once; include enough around it to be unique.',
      parameters: { type: 'object', required: ['old_text', 'new_text'], properties: { old_text: { type: 'string' }, new_text: { type: 'string' } } },
      run: async ({ old_text: from, new_text: to }) => {
        const html = await read(), count = from ? html.split(from).length - 1 : 0;
        if (count !== 1) throw new Error(count ? `The fragment occurs ${count} times; make it longer so it is unique.` : 'The fragment is not in the document; copy it exactly, including spaces.');
        await write(html.replace(from, () => to));
        return { text: 'Replaced.' };
      },
    },
    replace_scene: {
      description: 'Replace one whole scene <section> by its id with new markup (a single <section> with the same id). Videos of the scene stay outside it.',
      parameters: { type: 'object', required: ['scene_id', 'html'], properties: { scene_id: { type: 'string' }, html: { type: 'string' } } },
      run: async ({ scene_id: id, html: markup }) => {
        const html = await read(), scene = sceneElements(parseHtml(html).elements).find(element => element.attrs.id === id);
        if (!scene) throw new Error(`There is no scene with id "${id}". Scenes: ${[...scenesOf(html).keys()].join(', ')}.`);
        const next = markup.trim(), first = parseHtml(next).elements[0];
        if (first?.tag !== 'section' || first.start !== 0 || first.end !== next.length || first.attrs.id !== id) throw new Error(`Give exactly one <section id="${id}">, properly closed.`);
        await write(splice(html, [{ start: scene.start, end: scene.end, text: next }]));
        return { text: 'Scene replaced. Update the timeline if elements changed.' };
      },
    },
    rewrite_document: {
      description: 'Replace the whole document. Only for changes that touch most of it.',
      parameters: { type: 'object', required: ['html'], properties: { html: { type: 'string' } } },
      run: async ({ html }) => {
        const before = await read(), { width, height } = describeScenes(before);
        if (!isCompleteComposition(html)) throw new Error('The document is cut off or has no composition root.');
        await write(finalizeComposition(html, { width, height, duration: readCompositionDuration(html) || readCompositionDuration(before) }));
        state.rewritten = true;
        return { text: 'Document replaced.' };
      },
    },
  };
}

const keyOfProblem = item => `${item.code}|${item.message}`;

/**
 * Apply `request` to the composition of `engine`. `constraints` hold `required`
 * and `allowed` media paths, `textFree` scene indexes and `duration`. With
 * `preserve`, scenes the model does not name must stay identical. `settle` is the
 * deterministic cleanup every checked version gets. Problems the composition
 * already had do not block the work (unless `fix`, which is about them); they
 * are reported if they remain. Returns
 * `problems`, the model's `summary` and the number of `edits`.
 */
export async function editComposition({ engine, session, request, context = '', constraints = {}, preserve = false, fix = false, settle = html => html, images = [], threeMode = 'auto', phase = 'edit', signal, meter, trace, onProgress }) {
  const file = path.join(engine.workDir, 'index.html');
  const original = await fs.readFile(file, 'utf8');
  const settled = settle(original);
  const check = (options = {}) => validateComposition({ engine, ...constraints, ...options });
  // When correcting a new composition every problem counts.
  const known = new Set(fix ? [] : (await check({ runtime: false, required: [], textFree: [], texts: null, duration: null, scenes: null })).problems.map(keyOfProblem));
  const state = { edits: 0, rewritten: false, attempts: 0 };
  const asked = { required: [], textFree: [] };
  let best = null;
  const addedPaths = () => (session?.added() || []).map(entry => entry.path);
  const options = () => ({
    required: [...new Set([...(constraints.required || []), ...addedPaths()])],
    allowed: constraints.allowed ? [...new Set([...constraints.allowed, ...addedPaths()])] : null,
    textFree: [...new Set([...(constraints.textFree || []), ...asked.textFree])],
  });
  const tools = {
    ...(session ? session.tools : {}),
    ...(session ? { add_materials: {
      description: 'Add materials (m ids) or stock candidates (s ids) to the video and get the paths to use for them. Everything added must then appear in the video.',
      parameters: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', items: { type: 'string' } }, reason: { type: 'string', description: 'why, in the language of the request' } } },
      run: async ({ ids, reason }) => ({ text: (await session.add(ids, reason)).map(entry => `${entry.id} → ${entry.path} (${entry.asset.kind}, ${entry.asset.name})`).join('\n') }),
    } } : {}),
    ...editTools(file, state),
    finish: {
      description: 'Call when the work is done. The composition is then checked; if something is wrong you are told and can continue.',
      parameters: { type: 'object', required: ['summary', 'changed_scenes'], properties: {
        summary: { type: 'string', description: 'what you changed, one or two sentences in the language of the request' },
        changed_scenes: { type: 'array', items: { type: 'string' }, description: 'ids of the scenes you changed, added or removed' },
        required_materials: { type: 'array', items: { type: 'string' }, description: 'ids of the materials the request asks to see in the video' },
        text_free_scenes: { type: 'array', items: { type: 'integer' }, description: 'numbers (1 = first) of scenes the request wants without any text' } } },
      run: async ({ summary, changed_scenes: changed, required_materials: wanted = [], text_free_scenes: textFree = [] }, turn) => {
        state.attempts++;
        if (wanted.length && session) asked.required = (await session.add(wanted)).map(entry => entry.path);
        asked.textFree = textFree.map(number => number - 1);
        await onProgress?.('🔍 Verific rezultatul...');
        const html = settle(await fs.readFile(file, 'utf8'));
        await fs.writeFile(file, html);
        const { problems } = await check(options());
        if (preserve && !state.rewritten) {
          const changedBehind = untouchedScenes(settled, html, changed);
          if (changedBehind.length) problems.push({ code: 'unlisted_change', message: `Scenes ${changedBehind.join(', ')} changed or disappeared although you did not list them. Restore them, or list them in changed_scenes if the request needs it.` });
        }
        const blocking = problems.filter(item => !known.has(keyOfProblem(item)));
        if (!best || blocking.length <= best.blocking) best = { problems, blocking: blocking.length, html, summary };
        trace?.step(phase, 'check', { attempt: state.attempts }, blocking.length ? describeProblems(blocking) : 'All checks passed.');
        if (blocking.length && state.attempts < ATTEMPTS && !turn?.last) return { text: `Not finished. Fix these problems and call finish again:\n${describeProblems(blocking)}` };
        return { text: blocking.length ? `Accepted with ${blocking.length} problems left.` : 'All checks passed.', done: true };
      },
    },
  };

  const guide = await threeEditGuide({ html: original, instruction: request, mode: threeMode });
  const already = known.size ? `\n\nProblems the composition already has (fix those the request concerns):\n${[...known].map(key => `- ${key.slice(key.indexOf('|') + 1)}`).join('\n').slice(0, 3000)}` : '';
  const content = [{ type: 'text', text: `${context}${session ? `\n\n${session.overview()}\n${session.stockNote()}` : ''}${already}\n\nRequest:\n${request}\n\nComposition:\n${original}` },
    ...images.map(image => ({ type: 'image', mime_type: 'image/jpeg', data: image.toString('base64') }))];
  try {
    await runTools({ phase, model: engineModels().planner, system: guide ? `${RULES}\n\n${guide}` : RULES, input: [userInput(content)], tools, finish: 'finish', maxTurns: TURNS, signal, meter, trace, timeoutMs: 240_000,
      onTurn: turn => onProgress?.(turn === 1 ? '🤔 AI citește compoziția și cererea...' : `🤔 AI hotărăște pasul următor (pasul ${turn})...`),
      onCall: (name, args) => { const message = describeCall(name, args); return message ? onProgress?.(message) : undefined; } });
  } catch (err) {
    // Work that was never offered as finished may be half done; it is not kept.
    if (!best) { await fs.writeFile(file, original); throw err; }
    console.warn(`[engine] ${phase} stopped early:`, err.message);
  }
  await fs.writeFile(file, best.html);
  return { problems: best.problems, summary: best.summary, edits: state.edits };
}
