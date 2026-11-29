/**
 * Text to speech with a strict split between what is said (`text`, spoken
 * verbatim) and how it is said (`style`, never read aloud). Audio is cached by
 * content, so only edited lines are generated again.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { studioRoot } from './studio-store.js';

const MODEL = 'gemini-3.8-flash-tts';
const API = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const RETRY_STATUS = new Set([429, 500, 502, 503]);
export const SPEECH_KEY = /^[0-9a-f]{64}$/;

const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });
const clean = value => typeof value === 'string' ? value.trim() : '';

// A "take" asks for a new reading of the same words, since each one sounds a bit different.
export const speechKey = ({ voice, style, text, take = 0 }) => createHash('sha256').update(JSON.stringify([MODEL, voice, clean(style), clean(text), ...(take ? [take] : [])])).digest('hex');
export const speechFile = key => path.join(studioRoot(), 'speech', `${key}.wav`);

/** Header facts of a PCM WAV buffer. */
export function wavInfo(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Invalid WAV audio.');
  let offset = 12, format = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4), size = buffer.readUInt32LE(offset + 4);
    if (id === 'fmt ') format = { channels: buffer.readUInt16LE(offset + 10), rate: buffer.readUInt32LE(offset + 12), bits: buffer.readUInt16LE(offset + 22) };
    if (id === 'data' && format) {
      const dataStart = offset + 8, dataLength = Math.min(size, buffer.length - dataStart);
      return { ...format, dataStart, dataLength, duration: dataLength / (format.rate * format.channels * format.bits / 8) };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error('Invalid WAV audio.');
}

const findAudio = value => {
  if (!value || typeof value !== 'object') return null;
  if (value.type === 'audio' && typeof value.data === 'string') return value;
  for (const item of Object.values(value)) { const found = findAudio(item); if (found) return found; }
  return null;
};

async function request(body, attempt = 0) {
  let response;
  try {
    response = await fetch(API, { method: 'POST', headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
  } catch { throw problem(502, 'Serviciul de voce nu răspunde.'); }
  if (RETRY_STATUS.has(response.status) && attempt < 2) {
    await new Promise(resolve => setTimeout(resolve, 2000 * (attempt + 1) ** 2));
    return request(body, attempt + 1);
  }
  if (response.status === 429) throw problem(429, 'Limita de generare a vocii a fost atinsă. Încearcă mai târziu.');
  if (!response.ok) throw problem(502, `Serviciul de voce a răspuns cu eroarea ${response.status}: ${(await response.text().catch(() => '')).slice(0, 200)}`);
  return response.json();
}

/** Return the audio for one line, generating it only if it is not cached yet. */
export async function speak({ voice = 'Kore', style = '', text, take = 0 }) {
  if (!clean(text)) throw problem(400, 'Replica nu are text.');
  const key = speechKey({ voice, style, text, take }), file = speechFile(key);
  try { return { key, file, duration: wavInfo(await fs.readFile(file)).duration }; }
  catch (err) { if (err.code !== 'ENOENT') await fs.rm(file, { force: true }); }
  if (!process.env.GEMINI_API_KEY) throw problem(503, 'GEMINI_API_KEY nu este configurată.');
  const data = await request({
    model: MODEL,
    input: [{ type: 'user_input', content: [{ type: 'text', text: clean(text), ...(clean(style) ? { annotations: [{ type: 'speech_metadata', style: clean(style) }] } : {}) }] }],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ voice }] },
  });
  const audio = findAudio(data);
  if (!audio) throw problem(502, 'Serviciul de voce nu a returnat sunet.');
  const buffer = Buffer.from(audio.data, 'base64');
  const { duration } = wavInfo(buffer);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try { await fs.writeFile(temp, buffer, { flag: 'wx' }); await fs.rename(temp, file); }
  finally { await fs.rm(temp, { force: true }); }
  return { key, file, duration };
}
