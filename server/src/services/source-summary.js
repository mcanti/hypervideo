/**
 * Everything a recap needs from its source video, done locally except the
 * analysis: the part to look at is fetched, ffmpeg picks frames and WhisperX
 * writes the transcript, Gemini receives just those, and the chosen moments are
 * cut into project materials.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { analyzeVideo, usableMoments, clock } from './source-video.js';
import { probeSource, downloadSource, videoFacts, cutClip, grabFrame, extractAudio, MAX_ANALYSED_SECONDS } from './source-footage.js';
import { selectFrames } from './source-frames.js';
import { transcribe } from './transcription.js';
import { addAsset } from './project-assets.js';
import { insertIntoRoot } from './composition-html.js';
import { studioRead, studioRoot } from './studio-store.js';
import { mediaPath } from './version-pipeline.js';

export const FRAME_LIMITS = [40, 70, 100];
const MIN_PART = 10;
const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });
const round = value => Math.round(value * 10) / 10;
const cacheFile = parts => path.join(studioRoot(), 'sources', `${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}.json`);

/** The seconds to analyse: the whole video, or the part asked for. */
export function analysedPart(range, duration) {
  const start = range?.start ?? 0, end = Math.min(range?.end ?? duration, duration);
  if (start >= duration) throw problem(400, `Intervalul începe după sfârșitul videoclipului (${clock(duration)}).`);
  if (range && end - start < Math.min(MIN_PART, duration)) throw problem(400, `Intervalul trebuie să aibă cel puțin ${MIN_PART} secunde.`);
  if (end - start > MAX_ANALYSED_SECONDS) throw problem(400, `Se pot analiza cel mult ${MAX_ANALYSED_SECONDS / 60} de minute odată. Videoclipul are ${clock(duration)}: alege un interval.`);
  return { start, end, length: round(end - start), partial: start > 0 || end < duration };
}

/** An earlier result for the same request, if its materials are all still there. */
async function cached(file, projectId) {
  let saved;
  try { saved = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; }
  const library = await studioRead(data => data.assets.filter(asset => asset.projectId === projectId));
  const moments = saved.moments.map(moment => ({ ...moment, asset: library.find(asset => asset.id === moment.assetId) }));
  return moments.every(moment => moment.asset) ? { ...saved, moments } : null;
}

/**
 * `source` is `{url}` (YouTube) or `{asset, file}` (an uploaded video); `range`
 * is `{start, end}` in seconds. The chosen moments are added to the project's
 * materials; their times refer to the source video.
 */
export async function prepareSummary({ projectId, source, brief, seconds, range = null, maxFrames = 100, onProgress = () => {} }) {
  const store = cacheFile(['frames', projectId, source.url || source.asset.id, seconds, brief.trim(), range, maxFrames]);
  const earlier = await cached(store, projectId);
  if (earlier) return earlier;

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'www2video-source-'));
  try {
    await onProgress('🔎 Citesc informațiile videoclipului sursă...', 3);
    const facts = source.url ? await probeSource(source.url) : { ...await videoFacts(source.file), title: source.asset.name.replace(/\.\w{2,4}$/, ''), author: '' };
    const part = analysedPart(range, facts.duration);
    let file = source.file, offset = part.start, downloadedMB = 0;
    if (source.url) {
      await onProgress(part.partial ? `⬇️ Descarc doar intervalul ${clock(part.start)}–${clock(part.end)}...` : '⬇️ Descarc videoclipul sursă (cel mult 720p)...', 4);
      file = await downloadSource(source.url, dir, part.partial ? part : null);
      downloadedMB = round((await fs.stat(file)).size / 1048576);
      // A downloaded part starts at its own beginning.
      offset = 0;
    }
    const picture = await videoFacts(file);

    await onProgress('🖼️ Aleg cadrele și transcriu sunetul, local (poate dura câteva minute)...', 5);
    const [frames, speech] = await Promise.all([
      selectFrames(file, { from: offset, length: part.length, max: maxFrames, dir }),
      (async () => {
        if (!picture.hasAudio) return { language: '', segments: [] };
        const audio = path.join(dir, 'speech.mp3');
        await extractAudio(file, offset, part.length, audio);
        return transcribe(audio);
      })(),
    ]);
    if (!frames.length) throw problem(502, 'Nu au putut fi extrase cadre din videoclip.');

    await onProgress(`👀 AI analizează ${frames.length} cadre și transcriptul (videoclipul rămâne local)...`, 7);
    const analysis = await analyzeVideo({ frames: await Promise.all(frames.map(async frame => ({ t: frame.t, data: await fs.readFile(frame.file) }))),
      transcript: speech.segments, brief, seconds });
    const moments = usableMoments(analysis.moments, part.length);
    if (!moments.length) throw problem(502, 'AI nu a găsit momente utilizabile în videoclip. Încearcă din nou.');

    const title = facts.title || analysis.title, author = facts.author;
    for (const [index, moment] of moments.entries()) {
      await onProgress(`✂️ Decupez secvențele: ${index + 1} din ${moments.length}`, 8);
      const target = path.join(dir, `moment-${randomUUID()}.${moment.kind === 'clip' ? 'mp4' : 'jpg'}`);
      if (moment.kind === 'clip') await cutClip(file, offset + moment.start, round(moment.end - moment.start), target);
      // A still is taken from the middle of its moment, once it has settled.
      else await grabFrame(file, offset + Math.round((moment.start + moment.end) * 5) / 10, target);
      moment.start = round(part.start + moment.start); moment.end = round(part.start + moment.end);
      moment.asset = await addAsset(projectId, `Sursă ${clock(moment.start)} · ${moment.idea.slice(0, 60)}`, await fs.readFile(target), source.url || null,
        { source: { url: source.url || null, title, author, start: moment.start, end: moment.end, idea: moment.idea } });
      moment.assetId = moment.asset.id;
    }
    // What the analysis cost, shown to the user.
    const consumption = {
      frames: frames.length, frameLimit: maxFrames, transcriptCharacters: speech.segments.reduce((sum, segment) => sum + segment.text.length, 0), language: speech.language, transcribedOn: speech.device || '',
      tokens: analysis.tokens, downloadedMB, part: part.partial ? { start: part.start, end: part.end } : null,
    };
    const result = { url: source.url || null, title, author, duration: facts.duration, width: picture.width, height: picture.height, summary: analysis.summary, consumption, moments };
    await fs.mkdir(path.dirname(store), { recursive: true });
    await fs.writeFile(store, JSON.stringify({ ...result, moments: moments.map(({ asset, ...moment }) => moment) }));
    return result;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** What the composition must say and show. */
export function summaryPrompt({ title, author, summary, width, height, moments, consumption }) {
  const part = consumption?.part ? ` It covers only the part from ${clock(consumption.part.start)} to ${clock(consumption.part.end)}.` : '';
  const points = moments.map((moment, index) => `${index + 1}. ${moment.idea}
   Material: ${mediaPath(moment.asset)} (${moment.kind === 'clip' ? `video clip, ${(moment.end - moment.start).toFixed(1)}s` : 'still image'}). It shows: ${moment.shows}`).join('\n');
  return `## Source video to summarise
This video is a recap of "${title}"${author ? ` by ${author}` : ''}.${part} Summarise it faithfully: use only the facts below, never invent others, and never embed a link or a web video.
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
