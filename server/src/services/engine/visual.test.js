import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { visualCheck, frameTimes } from './visual.js';
import { createMeter } from './gemini.js';
import { createTrace } from './trace.js';
import { normalizeSettings } from '../settings-store.js';

vi.mock('node:child_process', async original => ({ ...await original(), execFile: vi.fn() }));
const page = `<!DOCTYPE html><html><head><script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script></head><body><div id="root" data-composition-id="main" data-start="0" data-width="720" data-height="1280" data-duration="4" style="position:relative"><section id="a" class="clip" data-start="0" data-duration="4" data-track-index="1" style="position:absolute; inset:0"><h1>Text tăiat</h1></section></div><script>window.__timelines={main:{}}</script></body></html>`;
let dir, snapshots = [];
beforeAll(async () => { process.env.GEMINI_API_KEY = 'test'; dir = await fs.mkdtemp(path.join(os.tmpdir(), 'visual-test-')); });
afterAll(() => fs.rm(dir, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());
vi.mocked(execFile).mockImplementation((_command, args, _options, done) => {
  snapshots.push(args);
  const output = args[args.indexOf('-o') + 1];
  fs.mkdir(output, { recursive: true }).then(() => fs.writeFile(path.join(output, 'contact-sheet.jpg'), 'cadre')).then(() => done(null, '', ''));
});
const model = (...turns) => {
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ status: 'requires_action', steps: turns.shift().map(([name, args], i) => ({ type: 'function_call', id: `v${requests.length}-${i}`, name, arguments: args })) }) };
  }));
  return requests;
};
const check = async (problems = []) => {
  await fs.writeFile(path.join(dir, 'index.html'), page);
  const left = await visualCheck({ engine: { workDir: dir, lintFindings: async () => ({ checked: true, findings: [] }) }, problems, job: { meter: createMeter(), trace: createTrace() } });
  return { left, html: await fs.readFile(path.join(dir, 'index.html'), 'utf8') };
};

describe('the visual check', () => {
  it('takes one late moment per scene, at most twelve', () => {
    const scenes = Array.from({ length: 20 }, (_, i) => ({ start: i * 2, duration: 2 }));
    expect(frameTimes(scenes)).toHaveLength(12);
    expect(frameTimes(scenes.slice(0, 2))).toEqual([1.5, 3.5]);
  });
  it('shows the frames to the model and keeps its correction', async () => {
    const requests = model([['replace_text', { old_text: 'Text tăiat', new_text: 'Text' }], ['finish', { summary: 'micșorat', changed_scenes: ['a'] }]]);
    const { left, html } = await check();
    expect(left).toEqual([]);
    expect(html).toContain('<h1>Text</h1>');
    expect(requests[0].input[0].content[1]).toEqual({ type: 'image', mime_type: 'image/jpeg', data: Buffer.from('cadre').toString('base64') });
    expect(snapshots.at(-1)).toContain('--at');
    expect(snapshots.at(-1)[2]).not.toBe(dir);
  });
  it('drops a correction that makes the checks worse', async () => {
    model([['replace_text', { old_text: 'Text tăiat', new_text: '<img src="media/nu-exista.png">' }], ['finish', { summary: 'x', changed_scenes: ['a'] }]],
      [['finish', { summary: 'x', changed_scenes: ['a'] }]], [['finish', { summary: 'x', changed_scenes: ['a'] }]]);
    expect((await check()).html).toBe(page);
  });
  it('leaves the video alone when the frames cannot be taken', async () => {
    vi.mocked(execFile).mockImplementationOnce((_c, _a, _o, done) => done(new Error('no browser'), '', 'no browser'));
    const before = [{ code: 'x', message: 'y' }];
    const { left, html } = await check(before);
    expect(left).toBe(before);
    expect(html).toBe(page);
  });
  it('is off unless chosen in the settings', () => {
    expect(normalizeSettings().ai).toEqual({ visualCheck: false });
    expect(normalizeSettings({ ai: { visualCheck: true } }).ai.visualCheck).toBe(true);
    expect(() => normalizeSettings({ ai: { visualCheck: 'da' } })).toThrow('Visual check');
  });
});
