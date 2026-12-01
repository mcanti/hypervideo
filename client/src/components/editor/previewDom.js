/** Reading the composition inside the preview player (same origin as the app). */
const documentOf = player => { try { return player?.iframeElement?.contentDocument || null; } catch { return null; } };
export const nodeOf = (player, id) => documentOf(player)?.querySelector(`[data-edit-id="${id}"]`) || null;
const find = nodeOf;

function visible(element) {
  for (let node = element; node?.nodeType === 1; node = node.parentElement) {
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    if (style.visibility === 'hidden' || Number(style.opacity) < 0.05) return false;
  }
  return true;
}

// How much of an element comes through its containers, up to its scene.
function opacityWithin(element) {
  let opacity = 1;
  for (let node = element; node?.nodeType === 1 && !node.classList.contains('clip'); node = node.parentElement) {
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return 0;
    opacity *= Number(style.opacity === '' ? 1 : style.opacity);
  }
  return opacity;
}

const STEP = 0.1, CLEAR = 0.9;

/**
 * A moment between `from` and `to` at which an element can be seen: `now` if it
 * shows well then, otherwise the middle of the longest stretch that shows it
 * best. Null when it never appears or the animations cannot be sought.
 */
export function momentShowing(player, id, from, to, now) {
  const element = find(player, id);
  let timelines = [];
  try { timelines = Object.values(player.iframeElement.contentWindow.__timelines || {}).filter(item => typeof item?.seek === 'function'); } catch { /* no access to the preview */ }
  if (!element || !timelines.length) return null;
  const at = time => { timelines.forEach(timeline => timeline.seek(time, false)); return opacityWithin(element); };
  if (now >= from && now <= to && at(now) >= CLEAR) return now;
  const samples = [];
  for (let time = from + STEP / 2; time < to; time += STEP) samples.push({ time, opacity: at(time) });
  const best = Math.max(0, ...samples.map(sample => sample.opacity));
  if (best < 0.05) return null;
  let longest = [], run = [];
  for (const sample of samples) {
    if (sample.opacity >= Math.min(CLEAR, best * 0.99)) run.push(sample.time); else run = [];
    if (run.length > longest.length) longest = [...run];
  }
  return Math.round(longest[Math.floor(longest.length / 2)] * 100) / 100;
}

/** The size of the video frame, in its own pixels. */
export function frameSize(player) {
  const view = documentOf(player)?.defaultView;
  return view?.innerWidth ? { width: view.innerWidth, height: view.innerHeight } : null;
}

/** How frame pixels map onto a node of the editor page. */
export function viewportOf(player, host) {
  const frame = player?.iframeElement, size = frameSize(player);
  const box = frame?.getBoundingClientRect(), origin = host?.getBoundingClientRect();
  if (!size || !box?.width || !origin) return null;
  return { ...size, scale: box.width / size.width, left: box.left - origin.left, top: box.top - origin.top, clientLeft: box.left, clientTop: box.top };
}

// Compositions often switch pointer events off on their scenes, which would hide
// them from the hit test. This preview only receives clicks through the editor.
function makeHittable(doc) {
  if (!doc.head || doc.getElementById('www2video-hit-test')) return;
  const style = doc.createElement('style');
  style.id = 'www2video-hit-test';
  style.textContent = '[data-edit-id], [data-edit-id] * { pointer-events: auto !important; }';
  doc.head.appendChild(style);
}

/**
 * The editable elements drawn at a point of the page, the one a click means
 * first: content wins over the scene it sits in, so footage behind a
 * transparent scene can be picked too.
 */
export function elementsAt(player, clientX, clientY) {
  const frame = player?.iframeElement, doc = documentOf(player);
  const box = frame?.getBoundingClientRect();
  if (!doc?.elementsFromPoint || !box?.width) return [];
  makeHittable(doc);
  const scale = doc.defaultView.innerWidth / box.width;
  const hits = doc.elementsFromPoint((clientX - box.left) * scale, (clientY - box.top) * scale)
    .map(element => element.closest('[data-edit-id]')).filter(element => element && visible(element));
  const unique = [...new Set(hits)];
  const content = unique.filter(element => !element.classList.contains('clip'));
  return [...content, ...unique.filter(element => element.classList.contains('clip'))].map(element => element.getAttribute('data-edit-id'));
}
export const elementAt = (player, clientX, clientY) => elementsAt(player, clientX, clientY)[0] || null;

const plain = rect => ({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });

/** The visible box of an element in frame pixels, with what is needed to change it. */
export function metricsOf(player, id) {
  const element = find(player, id);
  if (!element || !visible(element)) return null;
  const rect = plain(element.getBoundingClientRect());
  const parent = element.parentElement;
  const parentScale = parent?.offsetWidth ? parent.getBoundingClientRect().width / parent.offsetWidth : 1;
  const width = element.offsetWidth || rect.width, height = element.offsetHeight || rect.height;
  return {
    rect, width, height, parentScale: parentScale || 1,
    // How much larger the element looks than its own size, because of scaling.
    scale: element.offsetWidth ? rect.width / element.offsetWidth || 1 : 1,
    inline: element.ownerDocument.defaultView.getComputedStyle(element).display === 'inline',
    position: element.ownerDocument.defaultView.getComputedStyle(element).position,
  };
}

/** The boxes of the other elements, to line the dragged one up with. */
export function neighbourRects(player, id, ids) {
  const own = find(player, id);
  return ids.filter(other => other !== id).map(other => find(player, other))
    .filter(element => element && !own?.contains(element) && visible(element)).map(element => plain(element.getBoundingClientRect()));
}

/** Where an element is, relative to a node of the editor page. */
export function outlineOf(player, id, host) {
  const view = viewportOf(player, host), element = find(player, id);
  if (!view || !element || !visible(element)) return null;
  const rect = element.getBoundingClientRect();
  return { left: view.left + rect.left * view.scale, top: view.top + rect.top * view.scale, width: rect.width * view.scale, height: rect.height * view.scale };
}

/** A text colour that can be read on a scene: dark on a light background. */
export function textColorOn(player, sceneId) {
  const doc = documentOf(player), scene = find(player, sceneId);
  if (!doc || !scene) return undefined;
  for (const node of [scene, scene.parentElement, doc.body]) {
    const parts = /rgba?\(([^)]+)\)/.exec(node ? doc.defaultView.getComputedStyle(node).backgroundColor : '')?.[1].split(',').map(parseFloat);
    if (parts && parts[3] !== 0) return 0.299 * parts[0] + 0.587 * parts[1] + 0.114 * parts[2] > 140 ? '#111827' : '#ffffff';
  }
  return undefined;
}

/**
 * The styles an element needs to stay where it is on screen, placed freely under
 * `targetId` (`position`: inside, before or after it). Without a target it is
 * freed under its present parent. The move is tried out in the preview and undone.
 * Null when the parent stays the same and nothing has to change.
 */
export function placementFor(player, id, targetId = null, position = 'inside') {
  const element = find(player, id), target = targetId ? find(player, targetId) : element?.parentElement;
  if (!element || !target) return null;
  const parent = position === 'inside' ? target : target.parentElement;
  if (targetId && parent === element.parentElement) return null;
  const before = element.getBoundingClientRect(), width = element.offsetWidth, height = element.offsetHeight;
  const saved = { parent: element.parentNode, next: element.nextSibling, style: element.getAttribute('style') };
  if (targetId) {
    if (position === 'inside') parent.appendChild(element);
    else parent.insertBefore(element, position === 'before' ? target : target.nextSibling);
  }
  const text = /^(H[1-6]|P|SPAN|BLOCKQUOTE|UL|OL|LI)$/.test(element.tagName) || (!element.children.length && element.textContent.trim());
  const styles = {
    position: 'absolute', left: '0px', top: '0px', right: 'auto', bottom: 'auto', margin: '0px', 'box-sizing': 'border-box', 'max-width': 'none',
    // One pixel to spare, so text does not wrap differently.
    ...(width ? { width: `${width + (text ? 1 : 0)}px` } : {}), ...(height && !text ? { height: `${height}px`, 'max-height': 'none' } : {}),
  };
  for (const [property, value] of Object.entries(styles)) element.style.setProperty(property, value);
  const after = element.getBoundingClientRect();
  const host = element.offsetParent;
  const scale = host?.offsetWidth ? host.getBoundingClientRect().width / host.offsetWidth || 1 : 1;
  styles.left = `${Math.round((before.left - after.left) / scale * 10) / 10}px`;
  styles.top = `${Math.round((before.top - after.top) / scale * 10) / 10}px`;
  if (targetId) saved.parent.insertBefore(element, saved.next);
  if (saved.style === null) element.removeAttribute('style'); else element.setAttribute('style', saved.style);
  return styles;
}

/** The drawing order an element has now, or null for the default. */
export function stackingOf(player, id) {
  const element = find(player, id);
  const value = element?.ownerDocument.defaultView.getComputedStyle(element).zIndex;
  return value && value !== 'auto' ? value : null;
}

const PROPERTIES = ['font-family', 'font-size', 'font-weight', 'font-style', 'text-align', 'text-transform', 'letter-spacing', 'color', 'background-color', 'opacity', 'border-radius', 'position', 'z-index', 'object-fit'];

/** What the element looks like now, including styles from the page's style sheets. */
export function appearanceOf(player, id) {
  const element = find(player, id);
  if (!element) return null;
  const computed = element.ownerDocument.defaultView.getComputedStyle(element);
  return Object.fromEntries(PROPERTIES.map(property => [property, computed.getPropertyValue(property)]));
}
