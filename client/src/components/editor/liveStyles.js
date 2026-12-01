/**
 * Shows style changes in the preview at once, before the server has rebuilt it.
 * The animation library may already have folded an element's translation,
 * rotation and scale into its own transform, so those are applied as the
 * difference from what the loaded document was built with.
 */
import { nodeOf } from './previewDom.js';
import { pair, parsePair } from './geometry.js';

const originals = new WeakMap();
const degrees = value => parseFloat(value) || 0;
const factor = value => { const number = parseFloat(value); return number > 0 ? number : 1; };

/** `wanted` and `applied` are inline styles: as edited now, and as in the document. */
export function showStyles(player, id, wanted, applied = {}) {
  const element = nodeOf(player, id);
  if (!element) return;
  const seen = originals.get(element) || {};
  originals.set(element, seen);
  const names = new Set([...Object.keys(wanted), ...Object.keys(seen)]);
  for (const name of names) {
    if (name === 'font-family') continue;
    const value = wanted[name];
    if (value === applied[name] && !(name in seen)) continue;
    if (!(name in seen)) seen[name] = element.style.getPropertyValue(name);
    let next = value;
    if (name === 'translate') {
      const [bx, by] = parsePair(seen[name]), [wx, wy] = parsePair(value), [ax, ay] = parsePair(applied[name]);
      next = pair(bx + wx - ax, by + wy - ay);
    } else if (name === 'rotate') next = `${degrees(seen[name]) + degrees(value) - degrees(applied[name])}deg`;
    else if (name === 'scale') next = String(factor(seen[name]) * factor(value) / factor(applied[name]));
    // A property that is no longer set returns to what the document had.
    else if (value === undefined) next = seen[name];
    if (next === null || next === undefined || next === '') element.style.removeProperty(name);
    else element.style.setProperty(name, next);
  }
}
