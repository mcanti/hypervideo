import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { composeFromPrompt } from '../services/composer.js';
import { useMaterials } from '../services/creative.js';
import { prepareSummary } from '../services/source-summary.js';
import { writeScript } from '../services/narration-script.js';

const html = '<!DOCTYPE html><html><head></head><body><div id="root" data-composition-id="main" data-width="1280" data-height="720" data-duration="60"><section id="a" class="clip" data-start="0" data-duration="60"><h1>Sumar</h1></section></div><script>window.__timelines={main:{}}</script></body></html>';
vi.mock('../services/composer.js', () => ({ composeFromPrompt: vi.fn(), extractDesignTokens: vi.fn(), generateTTS: vi.fn(), generateSubtitles: vi.fn() }));
vi.mock('../services/creative.js', () => ({ rewriteBrief: vi.fn(), planSurprise: vi.fn(), gatherStock: vi.fn(), surpriseBrief: vi.fn(), useMaterials: vi.fn(async () => []) }));
vi.mock('../services/narration-script.js', () => ({
  writeScript: vi.fn(async () => ({ voice: 'Kore', style: '', segments: [{ id: 's', text: 'Text', direction: '' }] })),
  applyNarration: vi.fn(async ({ html, script }) => ({ html, script, text: 'Text', duration: 3, videoDuration: 60 })),
  readScript: vi.fn(async () => null), ensureNarration: vi.fn(async () => null),
}));
vi.mock('../services/source-summary.js', async original => ({ ...await original(), prepareSummary: vi.fn() }));
vi.mock('../services/hyperframes.js', async () => {
  const fs = await import('node:fs/promises'); const path = await import('node:path');
  class HyperFramesEngine {
    constructor(workDir) { this.workDir = workDir; }
    async init() { await fs.mkdir(this.workDir, { recursive: true }); }
    async writeComposition(value) { await fs.writeFile(path.join(this.workDir, 'index.html'), value); }
    async lint() { return { ok: true }; }
  }
  return { HyperFramesEngine, createEngine: vi.fn() };
});

const link = 'https://www.youtube.com/watch?v=PmkWP0muTqI';
let app, dir, projectId, source;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z4s0AAAAASUVORK5CYII=', 'base64');
const mp4 = Buffer.concat([Buffer.from('000000206674797069736f6d', 'hex'), Buffer.alloc(40)]);
const upload = async (name, body) => (await request(app).post(`/api/projects/${projectId}/assets/upload?name=${name}`).set('Content-Type', 'application/octet-stream').send(body)).body;
const generate = (prompt, options = {}) => request(app).post('/api/video/generate').send({ prompt, options: { projectId, duration: 10, ...options } });
const ready = id => vi.waitFor(async () => expect((await request(app).get(`/api/video/${id}/status`)).body.status).toBe('composition_ready'), { timeout: 8000 });
const versions = async () => (await request(app).get(`/api/projects/${projectId}/versions`)).body;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'recap-'));
  process.env.DB_PATH = path.join(dir, 'db.sqlite'); process.env.STUDIO_DIR = path.join(dir, 'studio'); process.env.GEMINI_API_KEY = 'test';
  vi.mocked(composeFromPrompt).mockResolvedValue(html);
  const { default: video } = await import('./video.js'); const { default: projects } = await import('./projects.js');
  app = express(); app.use(express.json()); app.use('/api/video', video); app.use('/api/projects', projects);
  projectId = (await request(app).post('/api/projects').send({ name: 'Sumar' })).body.id;
  source = await upload('interviu', mp4);
  const frame = await upload('cadru', png);
  vi.mocked(prepareSummary).mockResolvedValue({ url: link, title: 'Titlul sursei', author: 'Autor', summary: 'Rezumat', width: 1280, height: 720, consumption: { frames: 12, tokens: { total: 1 }, part: null },
    moments: [{ idea: 'Idee principală', shows: 'ecran', kind: 'frame', start: 1, end: 5, asset: frame }] });
});
afterAll(async () => { delete process.env.GEMINI_API_KEY; await fs.rm(dir, { recursive: true, force: true }); });

describe('generating a recap', () => {
  it('asks for the rights confirmation and a project before doing anything', async () => {
    for (const options of [{}, { sourceRights: 'true' }]) {
      const response = await generate(`sumar de la ${link}`, options);
      expect([response.status, response.body.error]).toEqual([400, expect.stringContaining('dreptul')]);
    }
    expect((await request(app).post('/api/video/generate').send({ prompt: `sumar ${link}`, options: { sourceRights: true } })).status).toBe(400);
    expect(await versions()).toEqual([]);
    expect(prepareSummary).not.toHaveBeenCalled();
  });

  it('passes the part to analyse and the frame limit, and refuses a wrong interval', async () => {
    for (const options of [{ sourceFrom: 'abc' }, { sourceFrom: '02:00', sourceTo: '01:00' }, { sourceTo: '0' }]) {
      const response = await generate(`sumar ${link}`, { sourceRights: true, ...options });
      expect([response.status, response.body.error], JSON.stringify(options)).toEqual([400, expect.stringContaining('Interval invalid')]);
    }
    expect(prepareSummary).not.toHaveBeenCalled();
    for (const [options, range, maxFrames] of [[{ sourceFrom: '1:00:00', sourceTo: '1:10:00', sourceFrames: 40 }, { start: 3600, end: 4200 }, 40],
      [{ sourceFrom: ' 02:30 ', sourceFrames: 5000 }, { start: 150, end: null }, 100], [{}, null, 100]]) {
      vi.mocked(prepareSummary).mockClear();
      const response = await generate(`sumar ${link}`, { sourceRights: true, ...options });
      await ready(response.body.videoId);
      expect(vi.mocked(prepareSummary).mock.calls[0][0]).toMatchObject({ range, maxFrames });
      const status = (await request(app).get(`/api/video/${response.body.videoId}/status`)).body;
      expect(status.debugInfo.source_video.consumption).toMatchObject({ frames: 12 });
      await request(app).delete(`/api/projects/${projectId}/versions/${(await versions())[0].id}`);
    }
  }, 30000);

  it('adds the footage to the version, tells the composer what to say and credits the source', async () => {
    const response = await generate(`Creează un sumar de la ${link}`, { sourceRights: true, useAudio: true });
    expect(response.status).toBe(202);
    await ready(response.body.videoId);
    expect(vi.mocked(prepareSummary).mock.calls[0][0]).toMatchObject({ projectId, source: { url: link }, seconds: 30 });
    const [prompt, options] = vi.mocked(composeFromPrompt).mock.calls.at(-1);
    expect(prompt).toContain('Creează un sumar de la (videoul sursă)');
    expect(prompt).not.toContain('youtube.com');
    expect(prompt).toContain('1. Idee principală');
    expect(options.projectAssets.map(asset => asset.name)).toEqual(['cadru']);
    expect(vi.mocked(useMaterials).mock.calls.at(-1)[0].required).toHaveLength(1);
    expect(vi.mocked(writeScript).mock.calls.at(-1)[0].brief).toContain('Idee principală');
    const [version] = await versions();
    expect(version.settings.duration).toBeGreaterThanOrEqual(30);
    expect(version.assets.map(asset => asset.name)).toEqual(['cadru']);
    const composition = (await request(app).get(`/api/video/${response.body.videoId}/composition`)).text;
    expect(composition).toContain('Sursa: Titlul sursei · Autor · youtu.be/PmkWP0muTqI');
  }, 15000);

  it('uses an uploaded clip as the source without placing the whole clip in the video', async () => {
    vi.mocked(composeFromPrompt).mockClear(); vi.mocked(prepareSummary).mockClear();
    const response = await generate(`Fă un sumar al @[interviu](${source.id})`, { sourceRights: true, assetIds: [source.id] });
    await ready(response.body.videoId);
    expect(vi.mocked(prepareSummary).mock.calls[0][0].source).toMatchObject({ asset: { id: source.id } });
    const [prompt, options] = vi.mocked(composeFromPrompt).mock.calls.at(-1);
    expect(prompt).not.toContain(source.id);
    expect(options.projectAssets.some(asset => asset.id === source.id)).toBe(false);
  }, 15000);

  it('leaves other briefs as they were, and stops when the source cannot be used', async () => {
    vi.mocked(prepareSummary).mockClear();
    const plain = await generate('Un video despre cursuri');
    await ready(plain.body.videoId);
    expect(prepareSummary).not.toHaveBeenCalled();
    vi.mocked(prepareSummary).mockRejectedValueOnce(new Error('YouTube blochează descărcarea.'));
    vi.mocked(composeFromPrompt).mockClear();
    const failed = await generate(`sumar ${link}`, { sourceRights: true });
    await vi.waitFor(async () => expect((await request(app).get(`/api/video/${failed.body.videoId}/status`)).body).toMatchObject({ status: 'failed', error: 'YouTube blochează descărcarea.' }), { timeout: 8000 });
    expect(composeFromPrompt).not.toHaveBeenCalled();
  }, 20000);
});
