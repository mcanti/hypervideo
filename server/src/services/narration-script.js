/**
 * The narration of a version is a script: lines with the exact spoken words, how
 * to say them, and the scene each one belongs to. The audio track is built from it.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { speak, speechKey, speechFile, wavInfo } from './speech.js';
import { describeScenes, applySceneEdits } from './scene-editor.js';
import { insertIntoRoot } from './composition-html.js';

export const SCRIPT_FILE = 'narration-script.json';
const GAP = 0.1, TAIL = 0.3, MAX_SEGMENTS = 60, CONCURRENCY = 3;
const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });
const round = value => Math.round(value * 1000) / 1000;
const line = (value, max) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

export const styleFor = (script, segment) => [script.style, segment.direction].map(value => (value || '').trim().replace(/[.;]+$/, '')).filter(Boolean).join('. ');
// A line without its own voice is read by the narration's voice.
export const lineInput = (script, segment) => ({ voice: segment.voice || script.voice, style: styleFor(script, segment), text: segment.text, take: segment.take || 0 });
export const scriptText = script => script.segments.map(segment => segment.text).join('\n');

const isVoice = value => typeof value === 'string' && /^[A-Za-z]{2,40}$/.test(value);

export function normalizeScript(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.segments) || input.segments.length > MAX_SEGMENTS) throw problem(400, 'Script de narare invalid.');
  if (!isVoice(input.voice)) throw problem(400, 'Voce invalidă.');
  const ids = new Set();
  const segments = input.segments.map(item => {
    const id = typeof item?.id === 'string' && /^[\w-]{1,60}$/.test(item.id) && !ids.has(item.id) ? item.id : randomUUID();
    ids.add(id);
    const text = line(item?.text, 2000), offset = Number(item?.offset ?? 0), start = Number(item?.start ?? 0);
    if (!text) throw problem(400, 'Fiecare replică trebuie să aibă text.');
    if (!Number.isFinite(offset) || offset < -600 || offset > 600) throw problem(400, 'Moment de început invalid.');
    const sceneId = typeof item.sceneId === 'string' && /^[A-Za-z][\w-]{0,100}$/.test(item.sceneId) ? item.sceneId : null;
    const take = Number.isInteger(item.take) && item.take > 0 && item.take < 1000 ? item.take : 0;
    const voice = item.voice || null;
    if (voice && !isVoice(voice)) throw problem(400, 'Voce invalidă la o replică.');
    return { id, sceneId, offset: round(offset), ...(Number.isFinite(start) && start > 0 ? { start: round(start) } : {}), text, direction: line(item.direction, 300), ...(voice ? { voice } : {}), ...(take ? { take } : {}) };
  });
  return { voice: input.voice, style: line(input.style, 600), segments };
}

/**
 * Absolute timing. A line follows its scene; if that scene no longer exists, its
 * last known time is used. Lines never overlap: a late one pushes the next.
 */
export function placeSegments(segments, scenes, durations) {
  const byId = new Map(scenes.map(scene => [scene.id, scene]));
  let end = 0;
  return segments.map((segment, index) => {
    const scene = byId.get(segment.sceneId);
    const wanted = scene ? scene.start + segment.offset : segment.sceneId ? segment.start ?? segment.offset : segment.offset;
    return { segment, index, wanted: Math.max(0, wanted), duration: durations[index] };
  }).sort((a, b) => a.wanted - b.wanted || a.index - b.index).map(item => {
    const start = round(Math.max(item.wanted, end ? end + GAP : 0));
    end = start + item.duration;
    return { ...item, start, end: round(end) };
  });
}

/** One mono track with silence between lines; all lines share one PCM format. */
export function mixLines(placed, buffers) {
  const infos = buffers.map(wavInfo);
  const { rate } = infos[0];
  if (infos.some(info => info.rate !== rate || info.channels !== 1 || info.bits !== 16)) throw new Error('Speech formats differ.');
  const frames = Math.max(...placed.map((item, i) => Math.round(item.start * rate) + infos[item.index].dataLength / 2));
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + frames * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  for (const item of placed) {
    const info = infos[item.index];
    buffers[item.index].copy(wav, 44 + Math.round(item.start * rate) * 2, info.dataStart, info.dataStart + info.dataLength);
  }
  return wav;
}

/** Turn delivery notes, a script, or nothing at all into separate spoken lines. */
export async function writeScript({ brief, scenes, source = '', style = '', voice = 'Kore' }) {
  if (!process.env.GEMINI_API_KEY) throw problem(503, 'GEMINI_API_KEY nu este configurată.');
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: 'gemini-3.5-flash', generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } }, { timeout: 120_000 });
  const sceneList = scenes.map((scene, i) => `${i + 1}. ${scene.duration}s, at most ${Math.max(2, Math.floor(scene.duration * 1.7))} words if you write them. On screen: ${scene.texts.map(text => text.value).join(' | ') || '(no text)'}`).join('\n');
  const result = await model.generateContent([
    { text: `You prepare the voiceover of a video. A speech engine will read every character of "text" aloud.
Return JSON only: {"style":"how the whole voiceover sounds, one short sentence","segments":[{"scene":1,"text":"exact words spoken","direction":"how to say this line, a few words, or empty"}]}
Rules:
- "text" holds only words to be spoken: no labels, speaker names, notes, stage directions, quotation marks around the line, or markdown. The only markup allowed inside it is <short pause>, <breath>, <sigh> and <laugh>.
- If the author's notes contain a script (quoted, or labelled as the voiceover text), use exactly its words, in order, without rewording, translating, adding or dropping any. Only split it between scenes.
- Notes about voice, tone, pace, emphasis, pronunciation or audio quality belong in "style" or "direction", never in "text". If a pronunciation note says how a web address or abbreviation must sound, describe it in "direction".
- If there is no script, write one from the brief and the on-screen text, within each scene's word limit. Never invent claims.
- Language of the spoken words: the one the author's notes or the brief explicitly ask for; otherwise the language of the on-screen text. The language that notes, brief or preferred delivery happen to be written in does not decide it, and a script given by the author is never translated.
- Keep "style" and "direction" in the language of the author's notes, or Romanian if there are none.` },
    { text: `Author's notes:\n${source.trim() || '(none)'}\n\nPreferred delivery (only how it sounds, never which language is spoken):\n${style.trim() || '(none)'}\n\nBrief:\n${brief}\n\nScenes:\n${sceneList || '1. whole video'}` },
  ]);
  const data = JSON.parse(result.response.text().trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  const used = new Map();
  const segments = (Array.isArray(data.segments) ? data.segments : []).map(item => {
    const scene = scenes[Math.min(Math.max(Math.round(Number(item.scene)) || 1, 1), scenes.length) - 1];
    const first = scene && !used.has(scene.id);
    if (scene) used.set(scene.id, true);
    return { sceneId: scene?.id || null, offset: first ? 0.2 : 0.2 + GAP, text: line(item.text, 2000), direction: line(item.direction, 300) };
  }).filter(item => item.text).slice(0, MAX_SEGMENTS);
  if (!segments.length) throw problem(502, 'AI nu a produs un text de narare.');
  return normalizeScript({ voice, style: style.trim() || data.style, segments });
}

const exists = file => fs.access(file).then(() => true, () => false);

/** Audio for every line, taken from the version, the cache, or the speech service. */
async function synthesize(script, segmentDir, onProgress) {
  const results = Array(script.segments.length);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < script.segments.length) {
      const index = next++, input = lineInput(script, script.segments[index]);
      const key = speechKey(input), stored = path.join(segmentDir, `${key}.wav`);
      const file = await exists(stored) ? stored : (await speak(input)).file;
      results[index] = { key, buffer: await fs.readFile(file) };
      await onProgress?.(++done, script.segments.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, script.segments.length) }, worker));
  return results;
}

const NARRATION = /<audio\b[^>]*\bid=["']narration["'][^>]*>\s*<\/audio>\n?/gi;
const SUBTITLES = /<!-- narration-subtitles:start -->[\s\S]*?<!-- narration-subtitles:end -->\n?/g;

export async function readScript(workDir) {
  try { return JSON.parse(await fs.readFile(path.join(workDir, SCRIPT_FILE), 'utf8')); }
  catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

/** Scene durations long enough to hold their own lines. */
function fittedScenes(script, scenes, durations) {
  return scenes.map(scene => {
    let end = 0;
    script.segments.forEach((segment, i) => {
      if (segment.sceneId !== scene.id) return;
      end = Math.max(segment.offset, end ? end + GAP : 0) + durations[i];
    });
    return { id: scene.id, duration: Math.max(scene.duration, Math.ceil((end + TAIL) * 10) / 10) };
  });
}

/**
 * Build the narration of a composition from its script: audio files, the single
 * narration element and the stored script. Subtitles of other audio are removed.
 */
export async function applyNarration({ workDir, html, script, fitScenes = false, onProgress }) {
  const segmentDir = path.join(workDir, 'audio', 'segments');
  const audio = await synthesize(script, segmentDir, onProgress);
  const durations = audio.map(item => wavInfo(item.buffer).duration);
  let output = html.replace(SUBTITLES, '');
  let scenes = describeScenes(output).scenes;
  if (fitScenes && scenes.length) {
    const fitted = fittedScenes(script, scenes, durations);
    if (fitted.some((item, i) => item.duration > scenes[i].duration)) {
      const edited = describeScenes(output).timingEditable ? applySceneEdits(output, { scenes: fitted }).html : output;
      output = edited; scenes = describeScenes(output).scenes;
    }
  }
  output = output.replace(NARRATION, '');
  const placed = placeSegments(script.segments, scenes, durations);
  const length = placed.length ? Math.max(...placed.map(item => item.end)) : 0;
  const videoLength = describeScenes(output).duration;
  await fs.mkdir(segmentDir, { recursive: true });
  if (placed.length) {
    for (const item of audio) await fs.writeFile(path.join(segmentDir, `${item.key}.wav`), item.buffer);
    await fs.writeFile(path.join(workDir, 'audio', 'narration.wav'), mixLines(placed, audio.map(item => item.buffer)));
    const audible = round(Math.min(length, videoLength || length));
    output = insertIntoRoot(output, `<audio id="narration" src="audio/narration.wav" data-start="0" data-duration="${audible}" data-full-duration="${round(length)}" data-track-index="10" data-volume="1"></audio>`);
  }
  const stored = { ...script, segments: placed.map(item => ({ ...item.segment, start: item.start })) };
  await fs.writeFile(path.join(workDir, SCRIPT_FILE), JSON.stringify(stored, null, 1));
  // State of the older waveform editor refers to audio that no longer exists.
  await fs.rm(path.join(workDir, 'narration-edit.json'), { force: true });
  await fs.writeFile(path.join(workDir, 'index.html'), output);
  return { html: output, script: stored, text: scriptText(stored), duration: length, videoDuration: videoLength };
}

const rebuilding = new Map();

/**
 * Build the voice of a version whose audio files are missing, such as an
 * imported one. Returns the new narration file, or null if nothing was missing.
 */
export function ensureNarration(workDir) {
  if (!rebuilding.has(workDir)) rebuilding.set(workDir, (async () => {
    const script = await readScript(workDir);
    const target = path.join(workDir, 'audio', 'narration.wav');
    if (!script?.segments.length || await exists(target)) return null;
    await applyNarration({ workDir, html: await fs.readFile(path.join(workDir, 'index.html'), 'utf8'), script });
    return target;
  })().finally(() => rebuilding.delete(workDir)));
  return rebuilding.get(workDir);
}

/** The script with what is known about each line's audio, for the editor. */
export async function scriptWithAudio(script, workDir) {
  const segments = await Promise.all(script.segments.map(async segment => {
    const key = speechKey(lineInput(script, segment));
    for (const file of [path.join(workDir, 'audio', 'segments', `${key}.wav`), speechFile(key)]) {
      try {
        const buffer = await fs.readFile(file);
        // Make audio stored with the version playable in drafts as well.
        if (file !== speechFile(key) && !(await exists(speechFile(key)))) { await fs.mkdir(path.dirname(speechFile(key)), { recursive: true }); await fs.writeFile(speechFile(key), buffer); }
        return { ...segment, key, duration: round(wavInfo(buffer).duration) };
      } catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    return { ...segment, key: null, duration: null };
  }));
  return { ...script, segments };
}

/** Unsaved preview: each generated line is its own timed audio element. */
export async function draftNarration(html, script) {
  const output = html.replace(NARRATION, '').replace(SUBTITLES, '');
  const ready = [];
  for (const segment of script.segments) {
    const key = speechKey(lineInput(script, segment));
    try { ready.push({ segment, key, duration: wavInfo(await fs.readFile(speechFile(key))).duration }); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  const placed = placeSegments(ready.map(item => item.segment), describeScenes(output).scenes, ready.map(item => item.duration));
  if (!placed.length) return output;
  return insertIntoRoot(output, placed.map((item, i) => `<audio id="narration-line-${i}" src="/api/speech/${ready[item.index].key}.wav" data-start="${item.start}" data-duration="${round(item.duration)}" data-track-index="${20 + i}" data-volume="1"></audio>`).join('\n'));
}
