/** Reading the composition inside the preview player (same origin as the app). */
const documentOf = player => { try { return player?.iframeElement?.contentDocument || null; } catch { return null; } };
const find = (player, id) => documentOf(player)?.querySelector(`[data-edit-id="${id}"]`) || null;

function visible(element) {
  for (let node = element; node?.nodeType === 1; node = node.parentElement) {
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    if (style.visibility === 'hidden' || Number(style.opacity) < 0.05) return false;
  }
  return true;
}

/**
 * The editable element drawn at a point of the page. Content wins over the scene
 * it sits in, so footage behind a transparent scene can be picked too.
 */
export function elementAt(player, clientX, clientY) {
  const frame = player?.iframeElement, doc = documentOf(player);
  const box = frame?.getBoundingClientRect();
  if (!doc?.elementsFromPoint || !box?.width) return null;
  const scale = doc.defaultView.innerWidth / box.width;
  const hits = doc.elementsFromPoint((clientX - box.left) * scale, (clientY - box.top) * scale)
    .map(element => element.closest('[data-edit-id]')).filter(element => element && visible(element));
  return (hits.find(element => !element.classList.contains('clip')) || hits[0])?.getAttribute('data-edit-id') || null;
}

/** Where an element is, relative to a node of the editor page. */
export function outlineOf(player, id, host) {
  const frame = player?.iframeElement, element = find(player, id);
  const box = frame?.getBoundingClientRect(), origin = host?.getBoundingClientRect();
  if (!element || !box?.width || !origin || !visible(element)) return null;
  const scale = box.width / frame.contentDocument.defaultView.innerWidth;
  const rect = element.getBoundingClientRect();
  return { left: box.left - origin.left + rect.left * scale, top: box.top - origin.top + rect.top * scale, width: rect.width * scale, height: rect.height * scale };
}

const PROPERTIES = ['font-family', 'font-size', 'font-weight', 'font-style', 'text-align', 'text-transform', 'letter-spacing', 'color', 'background-color', 'opacity', 'border-radius', 'position', 'z-index', 'object-fit'];

/** What the element looks like now, including styles from the page's style sheets. */
export function appearanceOf(player, id) {
  const element = find(player, id);
  if (!element) return null;
  const computed = element.ownerDocument.defaultView.getComputedStyle(element);
  const root = element.ownerDocument.querySelector('[data-composition-id]')?.getBoundingClientRect(), rect = element.getBoundingClientRect();
  return {
    ...Object.fromEntries(PROPERTIES.map(property => [property, computed.getPropertyValue(property)])),
    // Share of the frame, used by the position presets.
    share: root?.width ? { width: rect.width / root.width * 100, height: rect.height / root.height * 100 } : null,
  };
}
