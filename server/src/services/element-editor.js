/**
 * Element-level editing of a composition. The editor sends a list of operations
 * that are applied, in order, to the version's HTML. Every editable element has
 * a stable `data-edit-id`, so operations keep pointing at the same element.
 */
import { parseHtml, findRoot, isInside, setAttribute, removeAttribute, splice, VOID } from './composition-html.js';
import { repairComposition, sceneElements } from './composition-repair.js';
import { decodeEntities, encodeEntities, retimeScenes } from './scene-editor.js';
import { ANIMATIONS } from './timeline-scripts.js';
import { usesThree } from './three-skills.js';
import { elementMarkup } from './element-templates.js';

const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });
const round = value => Math.round(value * 1000) / 1000;
const MAX_OPS = 500, MAX_CODE = 200_000, MAX_DOCUMENT = 600_000;
const HIDDEN_TAGS = new Set(['script', 'style', 'link', 'meta', 'br', 'source', 'track', 'template', 'audio']);
const EDIT_ID = /^[a-z][a-z0-9-]{0,40}$/;
const NEW_ID = /^n[a-z0-9]{3,20}$/;
// Elements that may hold other elements without the browser rearranging them.
const CONTAINERS = new Set(['div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'ul', 'ol', 'li', 'blockquote']);

/** Web-safe families, and Google families with the weights they offer. */
export const FONTS = {
  Arial: null, Georgia: null, Impact: null, Tahoma: null, 'Times New Roman': null, 'Trebuchet MS': null, Verdana: null, 'Courier New': null,
  Inter: '400;500;700;800;900', Roboto: '400;500;700;900', Montserrat: '400;500;700;800;900', Poppins: '400;500;600;700;800',
  'Open Sans': '400;600;700;800', Lato: '400;700;900', Oswald: '400;500;700', 'Playfair Display': '400;600;700;900',
  Merriweather: '400;700;900', 'Bebas Neue': '400',
};

/* ---- Style values: only what the editor offers, so nothing else can be injected ---- */
const COLOR = String.raw`(?:#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?(?:\s*,\s*[\d.]+%?){2,3}\s*\)|transparent|white|black)`;
const LENGTH = String.raw`(?:-?\d{1,5}(?:\.\d{1,3})?(?:px|%|em)|0)`;
const exact = source => new RegExp(`^(?:${source})$`, 'i');
const STYLE_RULES = {
  'font-size': exact(LENGTH), 'font-weight': exact('[1-9]00|normal|bold'), 'font-style': exact('normal|italic'),
  'text-align': exact('left|center|right|justify'), 'text-transform': exact('none|uppercase|lowercase|capitalize'),
  'line-height': exact(String.raw`\d(?:\.\d{1,3})?`), 'letter-spacing': exact(LENGTH), color: exact(COLOR),
  background: exact(String.raw`none|${COLOR}|linear-gradient\(\s*(?:\d{1,3}deg|to [a-z ]+)(?:\s*,\s*${COLOR}(?:\s+\d{1,3}%)?)+\s*\)`),
  opacity: exact(String.raw`0|1|0?\.\d{1,3}`), 'border-radius': exact(LENGTH),
  border: exact(String.raw`none|${LENGTH} (?:solid|dashed|dotted) ${COLOR}`),
  'box-shadow': exact(String.raw`none|${LENGTH}(?: ${LENGTH}){1,3} ${COLOR}`),
  width: exact(`${LENGTH}|auto`), height: exact(`${LENGTH}|auto`),
  left: exact(`${LENGTH}|auto`), top: exact(`${LENGTH}|auto`), right: exact(`${LENGTH}|auto`), bottom: exact(`${LENGTH}|auto`),
  // Set together with a new size or place, so the layout around does not override it.
  margin: exact(LENGTH), 'box-sizing': exact('border-box'), 'max-width': exact(`${LENGTH}|none`), 'max-height': exact(`${LENGTH}|none`),
  'flex-shrink': exact('[01]'), display: exact('block|inline-block'),
  translate: exact(`${LENGTH} ${LENGTH}`), scale: exact(String.raw`\d{1,2}(?:\.\d{1,3})?`), rotate: exact(String.raw`-?\d{1,3}(?:\.\d{1,3})?deg`),
  'z-index': exact(String.raw`-?\d{1,4}`), 'object-fit': exact('contain|cover|fill'), position: exact('static|relative|absolute'),
};

/** `a: b; c: url(x;y)` as ordered [property, value] pairs. */
export function parseStyle(style = '') {
  const parts = []; let depth = 0, quote = '', current = '';
  for (const char of style) {
    if (quote) { if (char === quote) quote = ''; }
    else if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth++;
    else if (char === ')') depth = Math.max(0, depth - 1);
    if (char === ';' && !quote && !depth) { parts.push(current); current = ''; } else current += char;
  }
  parts.push(current);
  return parts.map(part => { const split = part.indexOf(':'); return split > 0 ? [part.slice(0, split).trim().toLowerCase(), part.slice(split + 1).trim()] : null; }).filter(Boolean);
}

/** The opening tag with the given declarations replaced; null removes one. */
function restyle(tag, current, changes) {
  let declarations = parseStyle(decodeEntities(current || ''));
  for (const [property, value] of Object.entries(changes)) {
    const replaced = property === 'background' ? [property, 'background-color', 'background-image'] : [property];
    if (property === 'margin') replaced.push('margin-top', 'margin-right', 'margin-bottom', 'margin-left');
    declarations = declarations.filter(([name]) => !replaced.includes(name));
    if (value !== null) declarations.push([property, value]);
  }
  return setAttribute(tag, 'style', declarations.map(([name, value]) => `${name}: ${value}`).join('; ') + (declarations.length ? ';' : ''));
}

/* ---- Reading the composition ---- */
const ancestors = element => { const list = []; for (let node = element.parent; node; node = node.parent) list.push(node); return list; };

function analyse(html) {
  const { elements, texts } = parseHtml(html);
  const root = findRoot(elements);
  const editable = root ? elements.filter(element => element !== root && isInside(element, root) && !HIDDEN_TAGS.has(element.tag)
    && element.attrs.id !== 'www2video-watermark' && !ancestors(element).some(node => node.tag === 'svg' || node.attrs.id === 'www2video-watermark')) : [];
  return { elements, texts, root, editable, scenes: sceneElements(elements) };
}

/** Give every editable element a `data-edit-id`; existing unique ones are kept. */
export function annotate(html) {
  const { editable } = analyse(html);
  let next = Math.max(0, ...editable.map(element => Number(/^e(\d+)$/.exec(element.attrs['data-edit-id'] || '')?.[1]) || 0)) + 1;
  const used = new Set(), edits = [];
  for (const element of editable) {
    const id = element.attrs['data-edit-id'];
    if (id && EDIT_ID.test(id) && !used.has(id)) { used.add(id); continue; }
    while (used.has(`e${next}`)) next++;
    used.add(`e${next}`);
    edits.push({ start: element.start, end: element.openEnd, text: setAttribute(html.slice(element.start, element.openEnd), 'data-edit-id', `e${next++}`) });
  }
  return edits.length ? splice(html, edits) : html;
}

const textRuns = (html, texts, element) => texts.filter(text => text.parent === element).map(text => {
  const raw = html.slice(text.start, text.end);
  const lead = raw.length - raw.trimStart().length, trail = raw.length - raw.trimEnd().length;
  return { start: text.start + lead, end: text.end - trail, value: decodeEntities(raw.slice(lead, raw.length - trail).replace(/\s+/g, ' ')) };
});

const sceneOf = (element, scenes) => scenes.find(scene => isInside(element, scene) || element.attrs['data-scene'] === scene.attrs.id) || null;

function kindOf(element, runs) {
  if (element.tag === 'img') return 'image';
  if (element.tag === 'video') return 'video';
  if (element.tag === 'canvas') return 'canvas';
  if (element.tag === 'svg') return 'shape';
  return runs.length ? 'text' : 'box';
}

/** The element tree of every scene, in drawing order. */
export function describeElements(html) {
  const { texts, editable, scenes } = analyse(html);
  const result = Object.fromEntries(scenes.map(scene => [scene.attrs.id, []]));
  for (const element of editable) {
    const scene = sceneOf(element, scenes);
    if (!scene || [element, ...ancestors(element)].some(node => 'data-edit-removed' in node.attrs)) continue;
    const isScene = element === scene, hoisted = !isInside(element, scene);
    const runs = textRuns(html, texts, element);
    const kind = isScene ? 'scene' : kindOf(element, runs);
    const src = element.attrs.src && !element.attrs.src.startsWith('data:') ? element.attrs.src : '';
    const given = decodeEntities(element.attrs['data-edit-name'] || '');
    const name = runs.map(run => run.value).join(' ') || given || src.split('/').pop() || decodeEntities(element.attrs.class || '').split(/\s+/)[0] || element.tag;
    const item = {
      id: element.attrs['data-edit-id'], tag: element.tag, kind, label: isScene ? 'Fundalul scenei' : name.slice(0, 50), name: given,
      // Footage must stay a child of the stage, so it cannot change places in the tree.
      container: CONTAINERS.has(element.tag), movable: !isScene && element.tag !== 'video',
      parentId: isScene ? null : hoisted ? scene.attrs['data-edit-id'] : element.parent.attrs['data-edit-id'],
      depth: isScene ? 0 : hoisted ? 1 : ancestors(element).indexOf(scene) + 1,
      texts: runs.map((run, index) => ({ index, value: run.value })), src,
      style: Object.fromEntries(parseStyle(decodeEntities(element.attrs.style || ''))),
      anim: element.attrs['data-anim'] ? { type: element.attrs['data-anim'], at: Number(element.attrs['data-anim-at']) || 0, duration: Number(element.attrs['data-anim-duration']) || 0.6 } : null,
    };
    // Footage placed behind its scene is listed right under the scene.
    if (hoisted) result[scene.attrs.id].splice(result[scene.attrs.id].findIndex(other => other.kind === 'scene') + 1, 0, item);
    else if (isScene) result[scene.attrs.id].unshift(item);
    else result[scene.attrs.id].push(item);
  }
  return result;
}

/** The source of every scene section, for the code editor. */
export const sceneCode = html => Object.fromEntries(analyse(html).scenes.map(scene => [scene.attrs.id, html.slice(scene.start, scene.end)]));

/* ---- Operations ---- */
function target(html, id) {
  const state = analyse(html);
  const element = state.editable.find(item => item.attrs['data-edit-id'] === id);
  if (!element) throw fail(409, 'Elementul nu mai există. Anulează ultima modificare sau redeschide editorul.');
  return { ...state, element };
}
function sceneById(html, sceneId) {
  const state = analyse(html);
  const scene = state.scenes.find(item => item.attrs.id === sceneId);
  if (!scene) throw fail(409, 'Scena nu mai există.');
  return { ...state, scene };
}
const openTag = (html, element) => html.slice(element.start, element.openEnd);
const replaceTag = (html, element, tag) => splice(html, [{ start: element.start, end: element.openEnd, text: tag }]);
const freshId = (elements, base) => { const used = new Set(elements.map(item => item.attrs.id)); let id = base; while (used.has(id)) id += 'x'; return id; };
// Narration uses track 10 and its draft lines 20+, so added footage starts higher.
const freeTrack = elements => Math.max(99, ...elements.map(item => Number(item.attrs['data-track-index']) || 0)) + 1;
const claimId = (editable, newId) => {
  if (!NEW_ID.test(newId || '') || editable.some(item => item.attrs['data-edit-id'] === newId)) throw fail(400, 'Identificator de element invalid.');
  return newId;
};
function assetOf(context, assetId, kinds) {
  const asset = context.assets.find(item => item.id === assetId);
  if (!asset || !kinds.includes(asset.kind)) throw fail(400, 'Materialul ales nu există în proiect.');
  context.usedAssets.add(asset.id);
  return asset;
}
const attribute = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

function addFontLink(html, name) {
  const weights = FONTS[name];
  if (!weights) return html;
  const href = `https://fonts.googleapis.com/css2?family=${name.replace(/ /g, '+')}:wght@${weights}&display=swap`;
  if (html.includes(href.replace(/&/g, '&amp;')) || html.includes(href)) return html;
  return html.replace(/<\/head>/i, () => `<link data-www2video="font" href="${href.replace(/&/g, '&amp;')}" rel="stylesheet">\n</head>`);
}

const OPERATIONS = {
  setText(html, { id, index, value }) {
    const { texts, element } = target(html, id);
    const run = textRuns(html, texts, element)[index];
    if (!run || typeof value !== 'string' || value.length > 2000) throw fail(400, 'Text invalid.');
    return splice(html, [{ start: run.start, end: run.end, text: encodeEntities(value) }]);
  },

  setStyle(html, { id, styles }) {
    const { element } = target(html, id);
    const entries = styles && typeof styles === 'object' ? Object.entries(styles) : [];
    if (!entries.length || entries.length > 30) throw fail(400, 'Stil invalid.');
    const changes = {}; let font = null;
    for (const [property, value] of entries) {
      if (property === 'font-family') {
        if (value !== null && !Object.hasOwn(FONTS, value)) throw fail(400, 'Font necunoscut.');
        font = value;
        changes[property] = value === null ? null : `'${value}', ${/Georgia|Times|Playfair|Merriweather/.test(value) ? 'serif' : 'sans-serif'}`;
        continue;
      }
      if (!Object.hasOwn(STYLE_RULES, property) || (value !== null && (typeof value !== 'string' || value.length > 300 || !STYLE_RULES[property].test(value)))) throw fail(400, `Valoare invalidă pentru ${property}.`);
      changes[property] = value;
      // Gradient text paints with a transparent fill, which would hide the colour.
      if (property === 'color') changes['-webkit-text-fill-color'] = value;
    }
    const out = replaceTag(html, element, restyle(openTag(html, element), element.attrs.style, changes));
    return font ? addFontLink(out, font) : out;
  },

  delete(html, { id }) {
    const { element, scenes, elements } = target(html, id);
    if (scenes.includes(element)) throw fail(400, 'O scenă se șterge cu „Șterge scena”.');
    const drawsWithScript = [element, ...elements.filter(item => isInside(item, element))].some(item => item.tag === 'canvas');
    // 3D code looks its canvas up by id, so it is hidden instead of removed.
    if (drawsWithScript && usesThree(html)) return replaceTag(html, element, setAttribute(restyle(openTag(html, element), element.attrs.style, { display: 'none' }), 'data-edit-removed', ''));
    return splice(html, [{ start: element.start, end: element.end, text: '' }]);
  },

  duplicate(html, { id, newId }) {
    const { element, scenes, elements, editable } = target(html, id);
    if (scenes.includes(element)) throw fail(400, 'Scenele nu se pot duplica.');
    claimId(editable, newId);
    let copy = html.slice(element.start, element.end);
    const parsed = parseHtml(copy).elements;
    if (parsed.some(item => item.tag === 'canvas')) throw fail(400, 'Desenele 3D nu se pot duplica.');
    let track = freeTrack(elements);
    const edits = parsed.map((item, position) => {
      let tag = copy.slice(item.start, item.openEnd);
      // Ids stay unique; media needs one to be played.
      tag = item.tag === 'video' || item.tag === 'audio' ? setAttribute(tag, 'id', freshId(elements, `${newId}-media${position}`)) : removeAttribute(tag, 'id');
      if ('data-track-index' in item.attrs) tag = setAttribute(tag, 'data-track-index', track++);
      tag = setAttribute(tag, 'data-edit-id', position ? `${newId}-${position}` : newId);
      if (!position) {
        const [x, y] = (parseStyle(decodeEntities(item.attrs.style || '')).find(([name]) => name === 'translate')?.[1] || '0px 0px').split(/\s+/).map(part => parseFloat(part) || 0);
        tag = restyle(tag, item.attrs.style, { translate: `${x + 24}px ${(y || 0) + 24}px` });
      }
      return { start: item.start, end: item.openEnd, text: tag };
    });
    copy = splice(copy, edits);
    return splice(html, [{ start: element.end, end: element.end, text: `\n${copy}` }]);
  },

  add(html, { sceneId, newId, kind, shape, assetId, color, emoji }, context) {
    const { scene, editable, elements, root } = sceneById(html, sceneId);
    claimId(editable, newId);
    const width = Number(root.attrs['data-width']) || 1280, height = Number(root.attrs['data-height']) || 720;
    const place = (share, more) => `position:absolute;left:${Math.round(width * (1 - share) / 2)}px;top:${Math.round(height * (1 - share) / 2)}px;width:${Math.round(width * share)}px;height:${Math.round(height * share)}px;z-index:30;${more}`;
    const inside = markup => splice(html, [{ start: scene.closeStart, end: scene.closeStart, text: `${markup}\n` }]);
    if (kind === 'image') {
      const asset = assetOf(context, assetId, ['image']);
      return inside(`<img data-edit-id="${newId}" src="${attribute(context.assetSrc(asset))}" alt="" style="${place(0.4, 'object-fit:contain;')}">`);
    }
    if (kind === 'video') {
      const asset = assetOf(context, assetId, ['video']);
      // The renderer plays a video only as a child of the stage, timed like its scene.
      const video = `<video id="${freshId(elements, `${newId}-video`)}" data-edit-id="${newId}" data-scene="${sceneId}" src="${attribute(context.assetSrc(asset))}" muted playsinline loop data-start="${attribute(scene.attrs['data-start'])}" data-duration="${attribute(scene.attrs['data-duration'])}" data-track-index="${freeTrack(elements)}" style="${place(0.5, 'object-fit:cover;')}"></video>`;
      return splice(html, [{ start: scene.end, end: scene.end, text: `\n${video}` }]);
    }
    if (color !== undefined && !(typeof color === 'string' && STYLE_RULES.color.test(color))) throw fail(400, 'Culoare invalidă.');
    // `shape` is how earlier editors named a rectangle or a circle.
    const markup = elementMarkup(kind === 'shape' ? (shape === 'circle' ? 'circle' : 'rect') : kind, { id: newId, width, height, color, emoji });
    if (!markup) throw fail(400, 'Tip de element necunoscut.');
    return inside(markup);
  },

  /** Change the place of an element in the tree: its parent and drawing order. */
  move(html, { id, targetId, position, styles }, context) {
    const { element, scenes, editable } = target(html, id);
    const destination = editable.find(item => item.attrs['data-edit-id'] === targetId);
    if (!destination) throw fail(409, 'Elementul de destinație nu mai există.');
    if (!['inside', 'before', 'after'].includes(position)) throw fail(400, 'Mutare invalidă.');
    if (scenes.includes(element)) throw fail(400, 'O scenă se mută pe timeline.');
    if (element.tag === 'video' || destination.tag === 'video') throw fail(400, 'Clipurile video stau direct pe scenă și nu își schimbă locul în listă.');
    if (isInside(destination, element)) throw fail(400, 'Un element nu poate fi mutat în el însuși.');
    if (position === 'inside' && !CONTAINERS.has(destination.tag)) throw fail(400, 'Elementul ales nu poate conține alte elemente.');
    const parent = position === 'inside' ? destination : destination.parent;
    if (!scenes.some(scene => isInside(parent, scene))) throw fail(400, 'Elementele rămân într-o scenă.');
    const markup = html.slice(element.start, element.end);
    const without = splice(html, [{ start: element.start, end: element.end, text: '' }]);
    const place = analyse(without).editable.find(item => item.attrs['data-edit-id'] === targetId);
    const at = position === 'inside' ? place.closeStart : position === 'before' ? place.start : place.end;
    const moved = splice(without, [{ start: at, end: at, text: markup }]);
    // New coordinates, which keep the element where it was on screen.
    return styles && Object.keys(styles).length ? OPERATIONS.setStyle(moved, { id, styles }, context) : moved;
  },

  setSource(html, { id, assetId }, context) {
    const { element } = target(html, id);
    if (element.tag !== 'img' && element.tag !== 'video') throw fail(400, 'Doar imaginile și clipurile au sursă.');
    const asset = assetOf(context, assetId, [element.tag === 'img' ? 'image' : 'video']);
    const tag = removeAttribute(removeAttribute(openTag(html, element), 'srcset'), 'poster');
    return replaceTag(html, element, setAttribute(tag, 'src', context.assetSrc(asset)));
  },

  setAnimation(html, { id, animation }) {
    const { element } = target(html, id);
    let tag = openTag(html, element);
    if (animation === null || animation?.type === 'original') {
      for (const name of ['data-anim', 'data-anim-at', 'data-anim-duration']) tag = removeAttribute(tag, name);
    } else {
      const at = Number(animation?.at), duration = Number(animation?.duration);
      if (!ANIMATIONS.includes(animation?.type) || !(at >= 0 && at <= 120) || !(duration >= 0.05 && duration <= 10)) throw fail(400, 'Animație invalidă.');
      for (const [name, value] of [['data-anim', animation.type], ['data-anim-at', round(at)], ['data-anim-duration', round(duration)]]) tag = setAttribute(tag, name, value);
    }
    return replaceTag(html, element, tag);
  },

  deleteScene(html, { sceneId }, context) {
    const { scene, scenes, root, elements } = sceneById(html, sceneId);
    if (scenes.length < 2) throw fail(400, 'Videoclipul trebuie să aibă cel puțin o scenă.');
    const start = Number(scene.attrs['data-start']), duration = Number(scene.attrs['data-duration']);
    const canvases = elements.filter(item => item.tag === 'canvas' && isInside(item, scene));
    // 3D code reads its section and canvas by id; an empty, untimed placeholder keeps it running.
    const placeholder = canvases.length && usesThree(html)
      ? `<div id="${sceneId}" hidden data-edit-removed style="display:none">${canvases.map(item => html.slice(item.start, item.end)).join('')}</div>` : '';
    const media = elements.filter(item => item.parent === root && item !== scene && item.attrs['data-scene'] === sceneId);
    const without = splice(html, [{ start: scene.start, end: scene.end, text: placeholder }, ...media.map(item => ({ start: item.start, end: item.end, text: '' }))]);
    context.deletedScenes.push(sceneId);
    const later = scenes.filter(item => item !== scene && Number(item.attrs['data-start']) > start);
    return retimeScenes(without, later.map(item => ({ id: item.attrs.id, start: round(Math.max(0, Number(item.attrs['data-start']) - duration)), duration: Number(item.attrs['data-duration']) }))).html;
  },

  setSceneCode(html, { sceneId, code }) {
    const { scene } = sceneById(html, sceneId);
    const source = typeof code === 'string' ? code.trim() : '';
    if (!source || source.length > MAX_CODE) throw fail(400, 'Codul scenei lipsește sau este prea mare.');
    if (/<script\b/i.test(source)) throw fail(400, 'Codul unei scene nu poate conține <script>; folosește „Toată compoziția”.');
    const { elements } = parseHtml(source);
    const first = elements[0];
    if (!first || first.start !== 0 || first.end !== source.length || first.closeStart === first.end || elements.filter(item => !item.parent).length !== 1) throw fail(400, 'Codul trebuie să fie un singur element <section>, închis corect.');
    const open = elements.find(item => item.end === item.openEnd && !VOID.has(item.tag) && !/\/\s*>$/.test(source.slice(item.start, item.openEnd)));
    if (open) throw fail(400, `Eticheta <${open.tag}> nu este închisă.`);
    if (first.attrs.id !== sceneId) throw fail(400, `Secțiunea trebuie să păstreze id="${sceneId}".`);
    let tag = source.slice(0, first.openEnd);
    // Timing is edited on the timeline.
    for (const name of ['data-start', 'data-duration', 'data-track-index']) if (name in scene.attrs) tag = setAttribute(tag, name, scene.attrs[name]);
    const classes = new Set((first.attrs.class || '').split(/\s+/).filter(Boolean)).add('clip');
    tag = setAttribute(tag, 'class', [...classes].join(' '));
    return splice(html, [{ start: scene.start, end: scene.end, text: tag + source.slice(first.openEnd) }]);
  },

  setDocument(_html, { html: document }) {
    if (typeof document !== 'string' || document.length > MAX_DOCUMENT) throw fail(400, 'Documentul lipsește sau este prea mare.');
    const { elements } = parseHtml(document);
    if (!/<!doctype html|<html\b/i.test(document) || !/<\/html\s*>/i.test(document) || !findRoot(elements)) throw fail(400, 'Documentul trebuie să fie HTML complet, cu rădăcina data-composition-id.');
    if (!sceneElements(elements).length) throw fail(400, 'Compoziția trebuie să aibă cel puțin o scenă (class="clip", id, data-start, data-duration).');
    if (!document.includes('__timelines')) throw fail(400, 'Lipsește window.__timelines, necesar pentru redare.');
    return document;
  },
};
const CODE = new Set(['setSceneCode', 'setDocument']);
const STRUCTURAL = new Set(['delete', 'deleteScene', 'duplicate', 'add', 'move']);

/**
 * Apply the editor's operations. `assets` are the project materials that may be
 * added, `assetSrc` gives the path each one has inside the composition.
 */
export function applyOps(input, ops = [], { assets = [], assetSrc = () => '' } = {}) {
  if (!Array.isArray(ops) || ops.length > MAX_OPS) throw fail(400, 'Listă de modificări invalidă.');
  const context = { assets, assetSrc, usedAssets: new Set(), deletedScenes: [] };
  const base = annotate(repairComposition(input));
  let html = base;
  for (const op of ops) {
    if (!op || !Object.hasOwn(OPERATIONS, op.type)) throw fail(400, 'Modificare necunoscută.');
    html = annotate(OPERATIONS[op.type](html, op, context));
  }
  // Repairing also adds or removes the animation scripts the elements need.
  if (ops.length) html = repairComposition(html);
  return {
    html, changed: html !== base, deletedScenes: context.deletedScenes, assetIds: [...context.usedAssets],
    codeChanged: ops.some(op => CODE.has(op.type)), structural: ops.some(op => STRUCTURAL.has(op.type)),
  };
}
