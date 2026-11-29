/** Read and edit the scenes of a composition: order, duration and visible text. */
import { parseHtml, findRoot, isInside, setAttribute, splice } from './composition-html.js';
import { repairComposition, sceneElements } from './composition-repair.js';
import { retimeScript } from './timeline-scripts.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const round = value => Math.round(value * 1000) / 1000;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', larr: '←', rarr: '→', euro: '€' };
export const decodeEntities = text => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
  if (entity[0] !== '#') return NAMED[entity] ?? match;
  const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : match;
});
export const encodeEntities = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');

function analyse(html) {
  const { elements, texts } = parseHtml(html);
  const root = findRoot(elements);
  const scenes = sceneElements(elements).map(element => {
    const start = Number(element.attrs['data-start']), duration = Number(element.attrs['data-duration']);
    const ownTexts = texts.filter(text => isInside(text.parent, element)).map(text => {
      const raw = html.slice(text.start, text.end);
      const lead = raw.length - raw.trimStart().length, trail = raw.length - raw.trimEnd().length;
      return { start: text.start + lead, end: text.end - trail, tag: text.parent.tag, value: decodeEntities(raw.slice(lead, raw.length - trail).replace(/\s+/g, ' ')) };
    });
    const media = elements.filter(item => ['video', 'img', 'audio'].includes(item.tag) && item.attrs.src
      && (isInside(item, element) || (item.parent === root && item.attrs['data-scene'] === element.attrs.id)))
      .map(item => ({ kind: item.tag === 'img' ? 'image' : item.tag, src: item.attrs.src.startsWith('data:') ? '' : item.attrs.src }));
    return { element, id: element.attrs.id, start, duration, texts: ownTexts, media };
  }).sort((a, b) => a.start - b.start);
  return { elements, root, scenes };
}

/** Heavily overlapping scenes are layered on purpose; their timing is locked. */
const isSequential = scenes => scenes.every((scene, i) => !i || scene.start >= scenes[i - 1].start + scenes[i - 1].duration - 1);

export function describeScenes(input) {
  const html = repairComposition(input);
  const { elements, root, scenes } = analyse(html);
  const narration = elements.find(element => element.tag === 'audio' && element.attrs.id === 'narration');
  return {
    width: Number(root?.attrs['data-width']) || 1280,
    height: Number(root?.attrs['data-height']) || 720,
    duration: Number(root?.attrs['data-duration']) || Math.max(0, ...scenes.map(scene => scene.start + scene.duration)),
    timingEditable: isSequential(scenes),
    narrationDuration: narration ? Number(narration.attrs['data-full-duration'] || narration.attrs['data-duration']) || null : null,
    scenes: scenes.map(scene => ({
      id: scene.id, start: scene.start, duration: scene.duration, media: scene.media,
      title: (scene.texts.find(text => /^h[1-3]$/.test(text.tag)) || scene.texts[0])?.value.slice(0, 60) || '',
      texts: scene.texts.map((text, index) => ({ index, tag: text.tag, value: text.value })),
    })),
  };
}

/**
 * Give scenes new times ({id,start,duration}), taking along their media, the
 * total length, the narration and their tweens.
 */
export function retimeScenes(html, moves) {
  const { elements, root, scenes } = analyse(html);
  const wanted = new Map(moves.map(move => [move.id, move]));
  const timing = scenes.map(scene => ({ ...scene, newStart: wanted.get(scene.id)?.start ?? scene.start, newDuration: wanted.get(scene.id)?.duration ?? scene.duration }));
  const changed = timing.filter(scene => Math.abs(scene.newStart - scene.start) > 0.0005 || Math.abs(scene.newDuration - scene.duration) > 0.0005);
  const total = round(Math.max(...timing.map(scene => scene.newStart + scene.newDuration)));
  if (!changed.length && Math.abs(total - Number(root.attrs['data-duration'])) < 0.0005) return { html, changed: false, total: null };
  if (total > 600) throw fail(400, 'The video cannot be longer than 600 seconds.');
  const replacements = [];
  const retime = (element, attributes) => {
    let tag = html.slice(element.start, element.openEnd);
    for (const [name, value] of Object.entries(attributes)) tag = setAttribute(tag, name, value);
    replacements.push({ start: element.start, end: element.openEnd, text: tag });
  };
  for (const scene of changed) {
    retime(scene.element, { 'data-start': scene.newStart, 'data-duration': scene.newDuration });
    for (const item of elements) {
      if (item === scene.element || !('data-start' in item.attrs)) continue;
      if (item.parent === root && item.attrs['data-scene'] === scene.id) retime(item, { 'data-start': scene.newStart, 'data-duration': scene.newDuration });
      else if (isInside(item, scene.element)) {
        const offset = Math.min(Math.max(0, Number(item.attrs['data-start']) - scene.start), Math.max(0, scene.newDuration - 0.1));
        const length = Number(item.attrs['data-duration']);
        const fills = Math.abs(length - scene.duration) < 0.05;
        retime(item, { 'data-start': round(scene.newStart + offset), ...(length > 0 ? { 'data-duration': round(fills ? scene.newDuration - offset : Math.min(length, scene.newDuration - offset)) } : {}) });
      }
    }
  }
  retime(root, { 'data-duration': total });
  // Narration keeps its own clock; it is only trimmed to the new length.
  for (const audio of elements.filter(item => item.tag === 'audio' && item.attrs.id === 'narration')) {
    const full = Number(audio.attrs['data-full-duration'] || audio.attrs['data-duration']);
    if (full > 0) retime(audio, { 'data-full-duration': full, 'data-duration': round(Math.min(full, total)) });
  }
  let result = splice(html, replacements);
  if (changed.length) {
    const changes = Object.fromEntries(changed.map(scene => [scene.id, { end: round(scene.start + scene.duration), startShift: round(scene.newStart - scene.start), endShift: round(scene.newStart + scene.newDuration - scene.start - scene.duration) }]));
    if (!/<\/body>/i.test(result)) throw fail(409, 'Composition body is missing.');
    result = result.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `${retimeScript(changes)}\n</body>`);
  }
  return { html: result, changed: changed.length > 0, total };
}

/**
 * edits.scenes: [{id,duration}] in playback order (optional).
 * edits.texts: [{sceneId,index,original,value}] (optional).
 */
export function applySceneEdits(input, edits = {}) {
  const html = repairComposition(input);
  const { elements, root, scenes } = analyse(html);
  if (!root || !scenes.length) throw fail(409, 'This composition has no editable scenes.');
  const byId = new Map(scenes.map(scene => [scene.id, scene]));
  const replacements = [];

  const { texts = [] } = edits;
  if (!Array.isArray(texts) || texts.length > 1000) throw fail(400, 'Invalid text edits.');
  const seen = new Set();
  for (const edit of texts) {
    const text = byId.get(edit?.sceneId)?.texts[edit?.index];
    if (!text || typeof edit.value !== 'string' || edit.value.length > 2000) throw fail(400, 'Invalid text edit.');
    if (text.value !== edit.original) throw fail(409, 'The text changed meanwhile. Reopen the editor.');
    if (seen.has(text.start)) throw fail(400, 'Duplicate text edit.');
    seen.add(text.start);
    if (edit.value !== text.value) replacements.push({ start: text.start, end: text.end, text: encodeEntities(edit.value) });
  }

  // New timing, preserving the original gaps (or crossfades) between positions.
  const requested = edits.scenes ?? scenes.map(scene => ({ id: scene.id, duration: scene.duration }));
  if (!Array.isArray(requested) || requested.length !== scenes.length || new Set(requested.map(item => item?.id)).size !== scenes.length || requested.some(item => !byId.has(item?.id))) throw fail(400, 'Every scene must be listed exactly once.');
  let cursor = scenes[0].start;
  const timing = requested.map((item, position) => {
    const duration = round(Number(item.duration));
    if (!Number.isFinite(duration) || duration < 0.5 || duration > 120) throw fail(400, 'A scene must last between 0.5 and 120 seconds.');
    const start = round(Math.max(0, cursor));
    const next = scenes[position + 1];
    cursor = start + duration + (next ? next.start - (scenes[position].start + scenes[position].duration) : 0);
    return { ...byId.get(item.id), newStart: start, newDuration: duration };
  });
  const moved = timing.some(scene => Math.abs(scene.newStart - scene.start) > 0.0005 || Math.abs(scene.newDuration - scene.duration) > 0.0005);
  const textChanged = replacements.length > 0;
  let result = splice(html, replacements), total = null;
  if (moved) {
    if (!isSequential(scenes)) throw fail(409, 'Scenes overlap in this composition; only text can be edited.');
    ({ html: result, total } = retimeScenes(result, timing.map(scene => ({ id: scene.id, start: scene.newStart, duration: scene.newDuration }))));
  }
  return { html: result, timingChanged: moved, textChanged, duration: total };
}
