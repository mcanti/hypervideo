/**
 * Everything a recap needs from its source video: the analysis, the moments cut
 * into project materials, the instructions for the composition and the credit.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { analyzeVideo, uploadVideo, usableMoments, clock } from './source-video.js';
import { probeSource, downloadSource, videoFacts, cutClip, grabFrame } from './source-footage.js';
import { addAsset } from './project-assets.js';
import { insertIntoRoot } from './composition-html.js';
import { studioRead, studioRoot } from './studio-store.js';
import { mediaPath } from './version-pipeline.js';

const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });
const cacheFile = parts => path.join(studioRoot(), 'sources', `${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}.json`);

/** An earlier result for the same request, if its materials are all still there. */
async function cached(file, projectId) {
  let saved;
  try { saved = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; }
  const library = await studioRead(data => data.assets.filter(asset => asset.projectId === projectId));
  const moments = saved.moments.map(moment => ({ ...moment, asset: library.find(asset => asset.id === moment.assetId) }));
  return moments.every(moment => moment.asset) ? { ...saved, moments } : null;
}

/**
 * `source` is `{url}` (YouTube) or `{asset, file}` (an uploaded video). The
 * chosen moments are added to the project's materials.
 */
export async function prepareSummary({ projectId, source, brief, seconds, onProgress = () => {} }) {
  const store = cacheFile([projectId, source.url || source.asset.id, seconds, brief.trim()]);
  const earlier = await cached(store, projectId);
  if (earlier) return earlier;

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'www2video-source-'));
  try {
    await onProgress('🔎 Citesc informațiile videoclipului sursă...', 3);
    let file = source.file || null;
    const facts = source.url ? await probeSource(source.url) : { ...await videoFacts(file), title: source.asset.name.replace(/\.\w{2,4}$/, ''), author: '' };

    await onProgress('👀 AI urmărește videoclipul sursă (poate dura câteva minute)...', 4);
    const video = source.url ? { uri: source.url } : await uploadVideo(file, source.asset.mime);
    let analysis;
    try { analysis = await analyzeVideo(video, { brief, seconds }); }
    finally { await video.remove?.(); }
    const moments = usableMoments(analysis.moments, facts.duration);
    if (!moments.length) throw problem(502, 'AI nu a găsit momente utilizabile în videoclip. Încearcă din nou.');

    if (source.url) {
      await onProgress('⬇️ Descarc imaginea videoclipului sursă...', 6);
      file = await downloadSource(source.url, dir);
    }
    const { width, height } = await videoFacts(file);
    const title = facts.title || analysis.title, author = facts.author || analysis.author;
    for (const [index, moment] of moments.entries()) {
      await onProgress(`✂️ Decupez secvențele: ${index + 1} din ${moments.length}`, 7);
      const target = path.join(dir, `moment-${randomUUID()}.${moment.kind === 'clip' ? 'mp4' : 'jpg'}`);
      if (moment.kind === 'clip') await cutClip(file, moment.start, Math.round((moment.end - moment.start) * 10) / 10, target);
      // A still is taken from the middle of its moment, once it has settled.
      else await grabFrame(file, Math.round((moment.start + moment.end) * 5) / 10, target);
      moment.asset = await addAsset(projectId, `Sursă ${clock(moment.start)} · ${moment.idea.slice(0, 60)}`, await fs.readFile(target), source.url || null,
        { source: { url: source.url || null, title, author, start: moment.start, end: moment.end, idea: moment.idea } });
      moment.assetId = moment.asset.id;
    }
    const result = { url: source.url || null, title, author, duration: facts.duration, width, height, summary: analysis.summary, tokens: analysis.tokens, moments };
    await fs.mkdir(path.dirname(store), { recursive: true });
    await fs.writeFile(store, JSON.stringify({ ...result, moments: moments.map(({ asset, ...moment }) => moment) }));
    return result;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** What the composition must say and show. */
export function summaryPrompt({ title, author, summary, width, height, moments }) {
  const points = moments.map((moment, index) => `${index + 1}. ${moment.idea}
   Material: ${mediaPath(moment.asset)} (${moment.kind === 'clip' ? `video clip, ${(moment.end - moment.start).toFixed(1)}s` : 'still image'}). It shows: ${moment.shows}`).join('\n');
  return `## Source video to summarise
This video is a recap of "${title}"${author ? ` by ${author}` : ''}. Summarise it faithfully: use only the facts below, never invent others, and never embed a link or a web video.
Summary: ${summary}

Points in order, each with the material that shows it. Give every point its own scene (a short opening scene and a closing scene may be added) and show that material in it:
${points}

Footage rules:
- The source picture is ${width}x${height}. Show it whole, in a box with that aspect ratio and object-fit:contain (never cropped with cover); put the headline and key facts in the space left over.
- A clip is a <video> that is a direct child of #root, placed before its scene section, with id, muted, playsinline, loop, data-scene, and data-start and data-duration equal to the scene's. A still is an <img> inside the scene section.
- Keep on-screen text short; the narration tells the details. Leave the bottom 70px free and add no source credit: it is added automatically.`;
}

const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Name the source on screen for the whole video. It can be edited like any element. */
export function addCredit(html, { title, author, url }) {
  if (html.includes('id="www2video-source"')) return html;
  const width = Number(html.match(/data-width="(\d+)"/)?.[1]) || 1280;
  const address = url ? `youtu.be/${new URL(url).searchParams.get('v')}` : '';
  const credit = [title, author, address].filter(Boolean).map(escape).join(' · ');
  return insertIntoRoot(html, `<div id="www2video-source" style="position:absolute;left:24px;bottom:20px;max-width:64%;z-index:40;font-family:Arial,sans-serif;font-size:${Math.max(13, Math.round(width / 52))}px;line-height:1.35;color:#ffffff;text-shadow:0 1px 4px rgba(0,0,0,0.9);">Sursa: ${credit}</div>`);
}
