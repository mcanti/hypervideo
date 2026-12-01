/**
 * Media a composition refers to but does not have, such as file names the model
 * made up. They would show as empty places in the video.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseHtml } from './composition-html.js';
import { repairComposition } from './composition-repair.js';
import { adjustComposition } from './composition-adjust.js';

// Addresses elsewhere, inline data and the app's own routes are not files of the composition.
const isLocal = source => !!source && !/^(?:[a-z][a-z0-9+.-]*:|\/|#|\$|\{)/i.test(source);
const decode = value => { try { return decodeURIComponent(value); } catch { return value; } };

const withoutComments = html => html.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
// A path into the composition's folders wherever it is written: in styles and scripts too.
const WRITTEN = /(?<![\w/.%-])(?:\.\/)?((?:media|assets|stock)\/[\w%.-]+\.[a-z0-9]{2,5})(?![\w/])/gi;

/** Every local file `html` names, in its elements, styles or scripts. */
export function referencedFiles(html) {
  const text = withoutComments(String(html));
  const { elements } = parseHtml(text);
  const sources = elements.flatMap(element => [
    ...(['img', 'video', 'audio', 'source'].includes(element.tag) ? [element.attrs.src] : []),
    element.tag === 'video' ? element.attrs.poster : null,
    ...String(element.attrs.srcset || '').split(',').map(item => item.trim().split(/\s+/)[0]),
    element.tag === 'image' ? element.attrs.href || element.attrs['xlink:href'] : null,
  ]);
  sources.push(...[...text.matchAll(WRITTEN)].map(match => match[1]));
  return [...new Set(sources.filter(isLocal).map(source => source.replace(/^\.\//, '')))];
}

/** The local images, clips and sounds of `html` that are not in `dir`. */
export async function missingMedia(html, dir) {
  const local = referencedFiles(html);
  const found = await Promise.all(local.map(source => fs.access(path.join(dir, decode(source.split(/[?#]/)[0]))).then(() => true, () => false)));
  return local.filter((_, index) => !found[index]);
}

/** Ask once to replace missing files with existing materials; returns what is still missing. */
export async function repairMissingMedia({ file, prompt, assets, onRetry }) {
  const dir = path.dirname(file), html = await fs.readFile(file, 'utf8');
  const missing = await missingMedia(html, dir);
  if (!missing.length) return [];
  await onRetry?.(missing);
  const revised = repairComposition(await adjustComposition({ html, prompt, assets, threeMode: 'off',
    instruction: `These files do not exist: ${missing.join(', ')}. Replace each of them with a fitting one of the available assets, using its exact path, a different one for each where there are enough. Remove an element only if no asset can take its place.` }));
  const left = await missingMedia(revised, dir);
  if (left.length >= missing.length) return missing;
  await fs.writeFile(file, revised);
  return left;
}
