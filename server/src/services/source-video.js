/**
 * A recap of an existing video: Gemini watches it and says which ideas matter
 * and which moments show them. The approach follows bradautomates/claude-video:
 * a YouTube link goes to Gemini as it is, a local file is uploaded and deleted.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { Readable } from 'node:stream';

const API = 'https://generativelanguage.googleapis.com';
const MODEL = 'gemini-3.5-flash';
export const CLIP_MIN = 2, CLIP_MAX = 8, REUSE_SECONDS = 60, REUSE_SHARE = 0.25;
const RETRY_STATUS = new Set([429, 500, 502, 503]);
const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });

/* ---- Which video the brief is about ---- */
const YOUTUBE = /https?:\/\/(?:(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?(?:[^\s#]*?&)?v=|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])[^\s)\]"'<>]*/i;
const SUMMARY_WORDS = /\b(sumar|sumariz\w*|rezumat|rezum[aă]\w*|recap\w*|summar(?:y|ise|ize)\w*)(?![\p{L}])/iu;

/** The first YouTube video linked in a text, with its address in canonical form. */
export function findVideoLink(text) {
  const match = YOUTUBE.exec(String(text || ''));
  return match ? { found: match[0], id: match[1], url: `https://www.youtube.com/watch?v=${match[1]}` } : null;
}

/** An uploaded clip is a source only when the brief asks for a summary of it. */
export function findVideoAsset(text, assets) {
  if (!SUMMARY_WORDS.test(String(text || ''))) return null;
  const mentioned = [...String(text).matchAll(/@\[[^\]]*\]\(([0-9a-f-]+)\)/gi)].map(match => match[1]);
  return assets.find(asset => asset.kind === 'video' && mentioned.includes(asset.id)) || null;
}

/* ---- Moments ---- */
/** `75`, `01:15` or `1:02:03` as seconds; null when it is not a time. */
export function parseTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  const match = /^\s*(?:(\d+):)?(\d{1,3}):(\d{1,2}(?:\.\d+)?)\s*$|^\s*(\d+(?:\.\d+)?)\s*s?\s*$/.exec(String(value ?? ''));
  if (!match) return null;
  return match[4] !== undefined ? Number(match[4]) : Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}
export const clock = seconds => {
  const total = Math.floor(seconds), hours = Math.floor(total / 3600);
  return `${hours ? `${hours}:` : ''}${String(Math.floor(total / 60) % 60).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};
const text = (value, max) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const round = value => Math.round(value * 10) / 10;

/**
 * Keep what can be used: times inside the video, clips of a few seconds that do
 * not overlap, and no more footage than a short quotation. Beyond that limit a
 * moment becomes a still frame.
 */
export function usableMoments(moments, duration, limit = 12) {
  const budget = Math.min(REUSE_SECONDS, duration * REUSE_SHARE);
  const result = []; let reused = 0, previousEnd = 0;
  const candidates = (Array.isArray(moments) ? moments : [])
    .map(item => ({ item, start: parseTime(item?.start), end: parseTime(item?.end) }))
    .filter(entry => entry.start !== null && entry.start < duration - 0.5 && text(entry.item.idea, 400))
    .sort((a, b) => a.start - b.start);
  for (const { item, start, end } of candidates) {
    if (result.length >= limit || start < previousEnd) continue;
    const length = Math.min(Math.max((end ?? start) - start, CLIP_MIN), CLIP_MAX, duration - start);
    const clip = item.kind === 'clip' && length >= CLIP_MIN && reused + length <= budget;
    if (clip) reused += length;
    previousEnd = start + length;
    result.push({ idea: text(item.idea, 400), shows: text(item.shows, 300), kind: clip ? 'clip' : 'frame', start: round(start), end: round(start + length) });
  }
  return result;
}

/* ---- Gemini ---- */
async function call(url, options, attempt = 0) {
  let response;
  try { response = await fetch(url, { ...options, signal: AbortSignal.timeout(options.timeout || 120_000), headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, ...options.headers } }); }
  catch { throw problem(502, 'Gemini nu răspunde. Încearcă din nou.'); }
  if (RETRY_STATUS.has(response.status) && attempt < 2 && !options.once) {
    await new Promise(resolve => setTimeout(resolve, 3000 * (attempt + 1) ** 2));
    return call(url, options, attempt + 1);
  }
  if (response.status === 429) throw problem(429, 'Limita Gemini a fost atinsă. Încearcă mai târziu.');
  if (!response.ok) throw problem(502, `Gemini a refuzat videoclipul (${response.status}): ${(await response.text().catch(() => '')).slice(0, 300)}`);
  return response;
}

const SCHEMA = { type: 'object', required: ['title', 'summary', 'moments'], properties: {
  title: { type: 'string' }, author: { type: 'string' }, language: { type: 'string' }, summary: { type: 'string' },
  moments: { type: 'array', items: { type: 'object', required: ['idea', 'start', 'end', 'kind', 'shows'], properties: {
    idea: { type: 'string' }, start: { type: 'string', description: 'MM:SS' }, end: { type: 'string', description: 'MM:SS' },
    kind: { type: 'string', enum: ['clip', 'frame'] }, shows: { type: 'string' } } } },
} };

export const momentCount = seconds => Math.min(10, Math.max(4, Math.round(seconds / 8)));

const analysisPrompt = (brief, seconds) => `You prepare a ${seconds}-second recap video of the video above.
The person's request (follow its focus, language and wishes):
"""
${String(brief).slice(0, 4000)}
"""
Return the title and author of the source video, a faithful summary of at most 120 words, and ${momentCount(seconds)} main points spread over the whole video, in order.
For each point give "idea" (one or two sentences), and the moment of ${CLIP_MIN} to ${CLIP_MAX} seconds whose picture illustrates it best: start and end as MM:SS, kind "clip" when movement matters or "frame" for a still such as a chart, screen or title, and "shows" saying exactly what is visible then.
Write "summary" and "idea" in the language of the request. State only what the video says or shows; never invent facts or timestamps.`;

/** `video` is `{uri}` for YouTube, or an uploaded file with its `mimeType`. */
export async function analyzeVideo(video, { brief, seconds }) {
  if (!process.env.GEMINI_API_KEY) throw problem(503, 'GEMINI_API_KEY nu este configurată.');
  const response = await call(`${API}/v1beta/interactions`, {
    method: 'POST', timeout: 600_000, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      input: [{ type: 'video', uri: video.uri, ...(video.mimeType ? { mime_type: video.mimeType } : {}), processing: 'agentic' }, { type: 'text', text: analysisPrompt(brief, seconds) }],
      response_format: { type: 'text', mime_type: 'application/json', schema: SCHEMA },
    }),
  });
  const data = await response.json();
  const answer = (data.steps || []).filter(step => step.type === 'model_output').flatMap(step => step.content || []).map(part => part.text || '').join('');
  let parsed;
  try { parsed = JSON.parse(answer.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { throw problem(502, 'Gemini nu a întors o analiză care poate fi citită. Încearcă din nou.'); }
  return {
    title: text(parsed.title, 200), author: text(parsed.author, 120), language: text(parsed.language, 40),
    summary: text(parsed.summary, 1500), moments: Array.isArray(parsed.moments) ? parsed.moments : [], tokens: data.usage?.total_tokens ?? null,
  };
}

/** Upload a local video for analysis. Returns it with `remove()`, to be called afterwards. */
export async function uploadVideo(file, mimeType, { pollMs = 3000, maxPolls = 300 } = {}) {
  const { size } = await fsp.stat(file);
  const start = await call(`${API}/upload/v1beta/files`, { method: 'POST', body: JSON.stringify({ file: { display_name: 'www2video-source' } }), headers: {
    'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start', 'X-Goog-Upload-Header-Content-Length': String(size), 'X-Goog-Upload-Header-Content-Type': mimeType, 'Content-Type': 'application/json' } });
  const session = start.headers.get('x-goog-upload-url');
  if (!session) throw problem(502, 'Videoclipul nu a putut fi trimis la Gemini.');
  const sent = await call(session, { method: 'POST', once: true, timeout: 900_000, duplex: 'half', body: Readable.toWeb(fs.createReadStream(file)), headers: { 'Content-Length': String(size), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' } });
  let info = (await sent.json()).file;
  const remove = () => call(`${API}/v1beta/${info.name}`, { method: 'DELETE', once: true }).catch(err => console.warn('[source] uploaded video not deleted (it expires in 48h):', err.message));
  for (let poll = 0; info?.state === 'PROCESSING' && poll < maxPolls; poll++) {
    await new Promise(resolve => setTimeout(resolve, pollMs));
    info = await (await call(`${API}/v1beta/${info.name}`, { method: 'GET' })).json();
  }
  if (info?.state !== 'ACTIVE') {
    if (info?.name) await remove();
    throw problem(502, 'Gemini nu a putut procesa videoclipul încărcat.');
  }
  return { uri: info.uri, mimeType: info.mimeType || mimeType, remove };
}
