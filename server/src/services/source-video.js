/**
 * A recap of an existing video: which ideas matter and which moments show them.
 * The video itself never leaves this machine: Gemini receives only still frames
 * chosen locally and a transcript made locally (see source-frames.js and
 * transcription.js).
 */

const API = 'https://generativelanguage.googleapis.com';
const MODEL = 'gemini-3.5-flash';
// About 260 tokens a frame; on-screen titles stay readable.
const FRAME_RESOLUTION = 'MEDIA_RESOLUTION_LOW';
const MAX_TRANSCRIPT = 200_000;
export const CLIP_MIN = 2, CLIP_MAX = 8, REUSE_SECONDS = 60, REUSE_SHARE = 0.25;
const RETRY_STATUS = new Set([429, 500, 502, 503]);
const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });
// How many frames the AI may be given.
export const FRAME_LIMITS = [40, 70, 100];

/* ---- Which video the brief is about ---- */
const YOUTUBE = /https?:\/\/(?:(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?(?:[^\s#]*?&)?v=|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])[^\s)\]"'<>]*/i;
const SUMMARY_WORDS = /\b(sumar|sumariz\w*|rezumat|rezum[aă]\w*|recap\w*|summar(?:y|ise|ize)\w*)(?![\p{L}])/iu;
const MENTION = /@\[[^\]]*\]\(([0-9a-f-]+)\)/gi;
const mentionedIds = text => [...String(text || '').matchAll(MENTION)].map(match => match[1]);
export const asksForSummary = text => SUMMARY_WORDS.test(String(text || ''));
/** The text with any YouTube address replaced, so it never reaches the composition. */
export const withoutVideoLinks = (text, replacement) => String(text).replace(new RegExp(YOUTUBE.source, 'gi'), replacement);

/** The first YouTube video linked in a text, with its address in canonical form. */
export function findVideoLink(text) {
  const match = YOUTUBE.exec(String(text || ''));
  return match ? { found: match[0], id: match[1], url: `https://www.youtube.com/watch?v=${match[1]}` } : null;
}

/** The first YouTube material the brief mentions; mentioning one asks for its summary. */
export function findLinkAsset(text, assets) {
  for (const id of mentionedIds(text)) {
    const asset = assets.find(item => item.id === id && item.kind === 'youtube');
    if (asset) return asset;
  }
  return null;
}

/** An uploaded clip is a source only when the brief asks for a summary of it. */
export function findVideoAsset(text, assets) {
  if (!asksForSummary(text)) return null;
  const mentioned = mentionedIds(text);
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
/** The part of the source to analyse (`mm:ss`, either end optional) and the frame limit. */
export function analysisChoices({ from, to, frames } = {}) {
  const [first, last] = [from, to].map(value => typeof value === 'string' ? value.trim() : '');
  const start = first ? parseTime(first) : 0, end = last ? parseTime(last) : null;
  if (start === null || (last && end === null) || (end !== null && end <= start)) throw problem(400, 'Interval invalid. Scrie timpii ca mm:ss, cu sfârșitul după început.');
  return { range: first || last ? { start, end } : null, maxFrames: FRAME_LIMITS.includes(Number(frames)) ? Number(frames) : FRAME_LIMITS.at(-1) };
}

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
async function call(url, body, attempt = 0) {
  let response;
  try { response = await fetch(url, { method: 'POST', headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(280_000) }); }
  catch { throw problem(502, 'Gemini nu răspunde. Încearcă din nou.'); }
  if (RETRY_STATUS.has(response.status) && attempt < 2) {
    await new Promise(resolve => setTimeout(resolve, 3000 * (attempt + 1) ** 2));
    return call(url, body, attempt + 1);
  }
  if (response.status === 429) throw problem(429, 'Limita Gemini a fost atinsă. Încearcă mai târziu.');
  if (!response.ok) throw problem(502, `Gemini a refuzat cererea (${response.status}): ${(await response.text().catch(() => '')).slice(0, 300)}`);
  return response;
}

const STRING = { type: 'STRING' };
const SCHEMA = { type: 'OBJECT', required: ['title', 'summary', 'moments'], properties: {
  title: STRING, summary: STRING,
  moments: { type: 'ARRAY', items: { type: 'OBJECT', required: ['idea', 'start', 'end', 'kind', 'shows'], properties: {
    idea: STRING, start: STRING, end: STRING, kind: { type: 'STRING', enum: ['clip', 'frame'] }, shows: STRING } } },
} };

export const momentCount = seconds => Math.min(10, Math.max(4, Math.round(seconds / 8)));

const analysisPrompt = (brief, seconds, hasTranscript) => `You prepare a ${seconds}-second recap video of a longer video. You do not get the video: you get still frames from it, each preceded by its time, ${hasTranscript ? 'and the transcript of its speech, with times' : 'and no transcript because it has no speech'}.
The person's request (follow its focus, language and wishes):
"""
${String(brief).slice(0, 4000)}
"""
Return the title the video seems to have, a faithful summary of at most 120 words, and ${momentCount(seconds)} main points spread over the whole material, in order.
For each point give "idea" (one or two sentences), and the moment of ${CLIP_MIN} to ${CLIP_MAX} seconds whose picture illustrates it best, close to a frame that shows it: start and end as MM:SS (or H:MM:SS), kind "clip" when movement matters (a person acting, a demonstration) or "frame" for a still such as a chart, screen or title, and "shows" saying exactly what is visible in that frame.
Write "summary" and "idea" in the language the request asks for; if it asks for none, in the language it is written in. State only what the frames show or the transcript says; never invent facts or times.`;

/**
 * `frames` are `{t, data}` JPEGs and `transcript` timed segments. This is all
 * Gemini receives, so the cost follows the number of frames.
 */
export async function analyzeVideo({ frames, transcript = [], brief, seconds }) {
  if (!process.env.GEMINI_API_KEY) throw problem(503, 'GEMINI_API_KEY nu este configurată.');
  const speech = transcript.map(segment => `[${clock(segment.start)}] ${segment.text}`).join('\n').slice(0, MAX_TRANSCRIPT);
  const parts = [{ text: analysisPrompt(brief, seconds, !!speech) },
    ...frames.flatMap(frame => [{ text: `[frame ${clock(frame.t)}]` }, { inlineData: { mimeType: 'image/jpeg', data: frame.data.toString('base64') } }]),
    ...(speech ? [{ text: `Transcript:\n${speech}` }] : [])];
  const response = await call(`${API}/v1beta/models/${MODEL}:generateContent`, JSON.stringify({
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, mediaResolution: FRAME_RESOLUTION },
  }));
  const data = await response.json();
  const answer = (data.candidates?.[0]?.content?.parts || []).map(part => part.text || '').join('');
  let parsed;
  try { parsed = JSON.parse(answer.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { throw problem(502, 'Gemini nu a întors o analiză care poate fi citită. Încearcă din nou.'); }
  const usage = data.usageMetadata || {};
  const images = usage.promptTokensDetails?.find(item => item.modality === 'IMAGE')?.tokenCount ?? null;
  return {
    title: text(parsed.title, 200), summary: text(parsed.summary, 1500), moments: Array.isArray(parsed.moments) ? parsed.moments : [],
    tokens: { total: usage.totalTokenCount ?? null, input: usage.promptTokenCount ?? null, images },
  };
}
