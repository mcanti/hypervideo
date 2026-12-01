/**
 * What is wrong with a composition, found by code rather than hoped for: the
 * static validator, files that do not exist, materials that were asked for or
 * were never offered, scenes that must stay without text, the length, scripts
 * that could reach the network and, for 3D, errors while playing.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { missingMedia, referencedFiles } from '../composition-media.js';
import { describeScenes } from '../scene-editor.js';
import { readCompositionDuration } from '../composition-duration.js';
import { parseHtml, findRoot } from '../composition-html.js';
import { staticProblems } from '../three-check.js';
import { usesThree, scriptsOf } from '../three-skills.js';

// Where a composition may load code from.
const SCRIPT_HOSTS = new Set(['cdn.jsdelivr.net', 'unpkg.com', 'cdnjs.cloudflare.com']);
// The preview shares the app's origin, so reaching into the page around it counts too.
const NETWORK = /\bfetch\s*\(|\bXMLHttpRequest\b|\bnew\s+WebSocket\b|\bsendBeacon\b|\bEventSource\b|\bimport\s*\(\s*['"`]https?:|(?<![.\w])(?:window\.)?(?:parent|top|opener)\.(?:document|fetch|location)\b/;
const problem = (code, message) => ({ code, message });

/** Scripts from unknown places, and code that talks to the network. */
export function unsafeScripts(html) {
  const problems = [], scripts = scriptsOf(String(html).replace(/<!--[\s\S]*?-->/g, ''));
  for (const { attrs } of scripts) {
    const source = /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs)?.slice(1).find(Boolean);
    if (!source || !/^(?:https?:)?\/\//i.test(source)) continue;
    let host = '';
    try { host = new URL(source, 'https://x').hostname; } catch { /* reported below */ }
    if (!SCRIPT_HOSTS.has(host)) problems.push(problem('unknown_script', `Remove the script loaded from ${source.slice(0, 120)}; only ${[...SCRIPT_HOSTS].join(', ')} are allowed.`));
  }
  if (scripts.some(script => !/importmap|json/i.test(script.attrs) && NETWORK.test(script.code))) {
    problems.push(problem('network_access', 'Remove fetch, XMLHttpRequest, WebSocket, sendBeacon, remote import() and any use of parent or top from the scripts; a video may not use the network or the page around it.'));
  }
  return problems;
}

/** The text a viewer can read in one scene. */
const textsOf = scene => scene.texts.map(text => text.value.trim()).filter(Boolean);
// Letters and digits only, so case, punctuation and line breaks do not matter.
const plain = value => String(value).normalize('NFC').toLocaleLowerCase('ro').replace(/[^\p{L}\p{N}]+/gu, '');

/** Whether `fragment` is part of a planned text, or planned texts put together. */
function wasPlanned(fragment, planned) {
  const value = plain(fragment);
  if (!value || planned.some(text => text.includes(value))) return true;
  let rest = value;
  for (const text of planned) if (text.length > 2) rest = rest.split(text).join('');
  return !rest;
}

/**
 * `required` and `allowed` are material paths (`media/…`): all of the first must
 * appear, and with `allowed` nothing else from `media/`. `textFree` lists the
 * scenes (counted from 0) that must show no text, and `texts` the only words the
 * video may show. `duration` is the length asked for. `runtime` plays the
 * composition when it uses 3D.
 */
export async function validateComposition({ engine, required = [], allowed = null, textFree = [], texts = null, duration = null, scenes = null, runtime = true }) {
  const file = path.join(engine.workDir, 'index.html');
  const html = await fs.readFile(file, 'utf8');
  const problems = [...unsafeScripts(html)];
  const root = findRoot(parseHtml(html).elements);
  if (!root) return { problems: [...problems, problem('no_root', 'The composition needs a root element with data-composition-id.')], checked: false };

  const used = new Set(referencedFiles(html));
  const missing = await missingMedia(html, engine.workDir);
  if (missing.length) problems.push(problem('missing_files', `These files do not exist: ${missing.join(', ')}. Use only the paths given for the materials.`));
  if (allowed) {
    const extra = [...used].filter(source => source.startsWith('media/') && !allowed.includes(source) && !missing.includes(source));
    if (extra.length) problems.push(problem('unplanned_media', `These materials were not chosen for this video: ${extra.join(', ')}. Use only the chosen ones.`));
  }
  const left = required.filter(source => !used.has(source));
  if (left.length) problems.push(problem('unused_materials', `Show every one of these materials, clearly visible: ${left.join(', ')}.`));

  const described = describeScenes(html);
  if (scenes && described.scenes.length !== scenes) problems.push(problem('scene_count', `The video has ${described.scenes.length} scenes; the plan has ${scenes}.`));
  for (const index of textFree) {
    const scene = described.scenes[index];
    const shown = scene ? textsOf(scene) : [];
    if (shown.length) problems.push(problem('text_in_text_free_scene', `Scene ${index + 1} (id "${scene.id}") must show no text at all, but it contains: ${shown.join(' | ').slice(0, 200)}. Remove every text element from it.`));
  }
  if (texts) {
    const planned = texts.map(plain).filter(Boolean).sort((a, b) => b.length - a.length);
    const extra = described.scenes.flatMap((scene, index) => textFree.includes(index) ? []
      : textsOf(scene).filter(value => !wasPlanned(value, planned)).map(value => `scene ${index + 1}: ${JSON.stringify(value.slice(0, 60))}`));
    if (extra.length) problems.push(problem('unplanned_text', `These texts are not in the plan: ${extra.slice(0, 20).join(', ')}. Remove them, with the elements that held them; add no labels, numbers, dates or captions of your own.`));
  }
  if (duration) {
    const actual = readCompositionDuration(html);
    if (actual && Math.abs(actual - duration) > 0.5) problems.push(problem('wrong_duration', `The video lasts ${actual} s; it must last ${duration} s. Change the scene timings and the root data-duration.`));
  }

  const lint = await engine.lintFindings?.() ?? { checked: false, findings: [] };
  for (const finding of lint.findings.slice(0, 8)) problems.push(problem(`lint:${finding.code}`, finding.message));

  let played = null;
  if (usesThree(html)) {
    for (const message of staticProblems(html)) problems.push(problem('three_rules', message));
    // The browser run is skipped by the CLI while the static validator has errors.
    if (runtime && engine.runtime && !lint.findings.length) {
      const result = await engine.runtime();
      played = result.checked;
      for (const message of result.findings) problems.push(problem('runtime_error', message));
    }
  }
  return { problems, checked: lint.checked && played !== false };
}

export const describeProblems = problems => problems.map((item, index) => `${index + 1}. [${item.code}] ${item.message}`).join('\n');
