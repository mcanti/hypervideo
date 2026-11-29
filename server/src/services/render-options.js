/** What the user may choose for an MP4 render, validated for the renderer. */
import { findRoot, parseHtml } from './composition-html.js';

export const FPS = [24, 25, 30, 50, 60];
export const QUALITIES = ['draft', 'looks', 'delivery'];

// The renderer's output sizes. It reaches them by drawing at a whole multiple of
// the composition size, so text and shapes stay sharp.
const PRESETS = [
  ['landscape', 1920, 1080], ['portrait', 1080, 1920], ['square', 1080, 1080],
  ['landscape-1440p', 2560, 1440], ['portrait-1440p', 1440, 2560], ['square-1440p', 1440, 1440],
  ['landscape-4k', 3840, 2160], ['portrait-4k', 2160, 3840], ['square-4k', 2160, 2160],
];

const invalid = message => Object.assign(new Error(message), { status: 400 });

/** `{fps, quality, scale}` from a request; anything left out keeps the default. */
export function renderOptions(body, fallbackQuality) {
  const { fps = 30, quality = fallbackQuality || 'draft', scale = 1 } = body || {};
  if (!FPS.includes(fps)) throw invalid(`Cadre pe secundă invalide. Alege: ${FPS.join(', ')}.`);
  if (body?.quality !== undefined && !QUALITIES.includes(quality)) throw invalid('Calitate necunoscută.');
  if (![1, 2, 3].includes(scale)) throw invalid('Rezoluție invalidă.');
  return { fps, quality, scale };
}

/** The renderer preset that enlarges this composition `scale` times. */
export function resolutionPreset(html, scale) {
  const root = findRoot(parseHtml(html).elements);
  const width = Number(root?.attrs['data-width']), height = Number(root?.attrs['data-height']);
  const preset = PRESETS.find(([, w, h]) => w === width * scale && h === height * scale);
  if (!preset) throw invalid(`Rezoluția ${scale}× nu este disponibilă pentru ${width}×${height}.`);
  return preset[0];
}
