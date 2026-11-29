import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { speak, wavInfo, speechKey } from './speech.js';
import { normalizeScript, placeSegments, mixLines, applyNarration, draftNarration, writeScript, styleFor, ensureNarration } from './narration-script.js';

const generate = vi.fn();
vi.mock('@google/generative-ai', () => ({ GoogleGenerativeAI: class { getGenerativeModel() { return { generateContent: generate }; } } }));

const RATE = 8000;
const tone = (seconds, value = 1000) => {
  const frames = Math.round(seconds * RATE), wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + frames * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) wav.writeInt16LE(value, 44 + i * 2);
  return wav;
};
const html = `<!DOCTYPE html><html><head></head><body><div id="root" data-composition-id="main" data-width="720" data-height="1280" data-duration="4">
<section id="a" class="clip" data-start="0" data-duration="2"><h1>Unu</h1></section><section id="b" class="clip" data-start="2" data-duration="2"><h1>Doi</h1></section>
<audio id="narration" src="audio/narration.wav" data-start="0" data-duration="4"></audio></div><script>window.__timelines={}</script>
<!-- narration-subtitles:start -->vechi<!-- narration-subtitles:end --></body></html>`;
const script = normalizeScript({ voice: 'Kore', style: 'Cald.', segments: [{ id: 'x', sceneId: 'a', offset: 0.2, text: ' Prima  replică ', direction: 'Entuziast' }, { id: 'y', sceneId: 'b', offset: 0.2, text: 'A doua' }] });
const lengths = { 'Prima replică': 3, 'A doua': 1 };

let dir, previous;
const api = vi.fn(async (_url, options) => {
  const { text } = JSON.parse(options.body).input[0].content[0];
  return { ok: true, status: 200, json: async () => ({ steps: [{ content: [{ type: 'audio', data: tone(lengths[text] || 1).toString('base64') }] }] }) };
});
beforeAll(async () => { previous = process.env.STUDIO_DIR; dir = await fs.mkdtemp(path.join(os.tmpdir(), 'speech-')); process.env.STUDIO_DIR = dir; process.env.GEMINI_API_KEY = 'test'; vi.stubGlobal('fetch', api); });
afterAll(async () => { vi.unstubAllGlobals(); delete process.env.GEMINI_API_KEY; if (previous === undefined) delete process.env.STUDIO_DIR; else process.env.STUDIO_DIR = previous; await fs.rm(dir, { recursive: true, force: true }); });
afterEach(() => { generate.mockReset(); });

describe('speech', () => {
  it('sends the words and the delivery in separate fields and reuses the audio', async () => {
    const first = await speak({ voice: 'Puck', style: 'calm', text: 'Salut' });
    await speak({ voice: 'Puck', style: 'calm', text: 'Salut' });
    expect(api).toHaveBeenCalledTimes(1);
    const body = JSON.parse(api.mock.calls[0][1].body);
    expect(body.input[0].content[0]).toEqual({ type: 'text', text: 'Salut', annotations: [{ type: 'speech_metadata', style: 'calm' }] });
    expect(body.generation_config.speech_config).toEqual([{ voice: 'Puck' }]);
    expect(first.duration).toBe(1);
    expect(speechKey({ voice: 'Puck', style: 'vesel', text: 'Salut' })).not.toBe(first.key);
    expect(speechKey({ voice: 'Puck', style: 'calm', text: 'Salut', take: 1 })).not.toBe(first.key);
    expect(speechKey({ voice: 'Puck', style: 'calm', text: 'Salut', take: 0 })).toBe(first.key);
  });
});

describe('narration script', () => {
  it('keeps the words exact and combines overall and per-line delivery', () => {
    expect(script.segments[0].text).toBe('Prima replică');
    expect(styleFor(script, script.segments[0])).toBe('Cald. Entuziast');
    expect(() => normalizeScript({ voice: 'Kore', segments: [{ text: ' ' }] })).toThrow(/text/);
  });
  it('reads each line in its own voice, or else in the narration voice', async () => {
    const mixed = normalizeScript({ voice: 'Kore', style: 'Cald.', segments: [{ id: 'x', text: 'Eu cu vocea mea', voice: 'Puck' }, { id: 'y', text: 'Eu cu vocea comună', voice: '' }] });
    expect(mixed.segments.map(item => item.voice)).toEqual(['Puck', undefined]);
    api.mockClear();
    const workDir = path.join(dir, 'voices'); await fs.mkdir(workDir, { recursive: true });
    const result = await applyNarration({ workDir, html, script: mixed });
    const spoken = Object.fromEntries(api.mock.calls.map(([, options]) => { const body = JSON.parse(options.body); return [body.input[0].content[0].text, body.generation_config.speech_config[0].voice]; }));
    expect(spoken).toEqual({ 'Eu cu vocea mea': 'Puck', 'Eu cu vocea comună': 'Kore' });
    expect(result.script.segments.map(item => item.voice)).toEqual(['Puck', undefined]);
    expect(() => normalizeScript({ voice: 'Kore', segments: [{ text: 'a', voice: '../x' }] })).toThrow(/replică/);
  });
  it('places lines with their scenes without overlapping', () => {
    const placed = placeSegments(script.segments, [{ id: 'a', start: 0 }, { id: 'b', start: 2 }], [3, 1]);
    expect(placed.map(item => [item.segment.id, item.start, item.end])).toEqual([['x', 0.2, 3.2], ['y', 3.3, 4.3]]);
  });
  it('mixes lines into one track with silence between them', () => {
    const wav = mixLines([{ index: 0, start: 0.5, end: 1.5 }], [tone(1)]);
    expect(wavInfo(wav).duration).toBeCloseTo(1.5);
    expect(wav.readInt16LE(44)).toBe(0);
    expect(wav.readInt16LE(44 + 0.5 * RATE * 2)).toBe(1000);
  });
  it('builds the narration, stretches scenes that are too short and drops old subtitles', async () => {
    const workDir = path.join(dir, 'composition'); await fs.mkdir(workDir, { recursive: true });
    await fs.writeFile(path.join(workDir, 'narration-edit.json'), '{}');
    const result = await applyNarration({ workDir, html, script, fitScenes: true });
    expect(result.text).toBe('Prima replică\nA doua');
    expect(result.html).toContain('id="a" class="clip" data-start="0" data-duration="3.5"');
    expect(result.html).toContain('id="b" class="clip" data-start="3.5" data-duration="2"');
    expect(result.html.match(/id="narration"/g)).toHaveLength(1);
    expect(result.html).not.toContain('vechi');
    expect(result.script.segments.map(item => item.start)).toEqual([0.2, 3.7]);
    expect(wavInfo(await fs.readFile(path.join(workDir, 'audio', 'narration.wav'))).duration).toBeCloseTo(4.7);
    await expect(fs.access(path.join(workDir, 'narration-edit.json'))).rejects.toThrow();
    const draft = await draftNarration(result.html, result.script);
    expect(draft.match(/id="narration-line-\d"/g)).toHaveLength(2);
    expect(draft).not.toContain('id="narration" ');
  });
  it('rebuilds a missing voice once, as after an import', async () => {
    const workDir = path.join(dir, 'imported'); await fs.mkdir(workDir, { recursive: true });
    await applyNarration({ workDir, html, script });
    expect(await ensureNarration(workDir)).toBeNull();
    await fs.rm(path.join(workDir, 'audio'), { recursive: true });
    const [first, second] = await Promise.all([ensureNarration(workDir), ensureNarration(workDir)]);
    expect(first).toBe(path.join(workDir, 'audio', 'narration.wav'));
    expect(second).toBe(first);
    expect(wavInfo(await fs.readFile(first)).duration).toBeGreaterThan(1);
    expect((await fs.readFile(path.join(workDir, 'index.html'), 'utf8')).match(/id="narration"/g)).toHaveLength(1);
    expect(await ensureNarration(path.join(dir, 'composition-without-script'))).toBeNull();
  });
  it('removes the narration when no lines remain', async () => {
    const workDir = path.join(dir, 'empty'); await fs.mkdir(workDir, { recursive: true });
    const result = await applyNarration({ workDir, html, script: { ...script, segments: [] } });
    expect(result.html).not.toContain('id="narration"');
    expect(result.duration).toBe(0);
  });
  it('maps proposed lines to scenes and keeps the requested delivery', async () => {
    generate.mockResolvedValue({ response: { text: () => JSON.stringify({ style: 'altul', segments: [{ scene: 2, text: 'Doi', direction: 'lent' }, { scene: 9, text: 'Trei' }, { scene: 1, text: '' }] }) } });
    const result = await writeScript({ brief: 'b', scenes: [{ id: 'a', duration: 2, texts: [] }, { id: 'b', duration: 2, texts: [] }], style: 'cald' });
    expect(result.style).toBe('cald');
    expect(result.segments.map(item => [item.sceneId, item.text, item.direction])).toEqual([['b', 'Doi', 'lent'], ['b', 'Trei', '']]);
  });
});
