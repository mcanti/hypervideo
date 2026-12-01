import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { composeFromPrompt } from '../services/composer.js';
import { useMaterials, rewriteBrief } from '../services/creative.js';
import { materialsForBrief } from '../services/brief-materials.js';
import { adjustComposition } from '../services/composition-adjust.js';

const html = '<!DOCTYPE html><html><head></head><body><div id="root" data-composition-id="main" data-width="720" data-height="1280" data-duration="5"><section id="a" class="clip" data-start="0" data-duration="5"><h1>T</h1></section></div><script>window.__timelines={main:{}}</script></body></html>';
vi.mock('../services/composer.js', () => ({ composeFromPrompt: vi.fn(), extractDesignTokens: vi.fn(), generateTTS: vi.fn(), generateSubtitles: vi.fn() }));
vi.mock('../services/creative.js', () => ({ rewriteBrief: vi.fn(), planSurprise: vi.fn(), gatherStock: vi.fn(), surpriseBrief: vi.fn(), useMaterials: vi.fn(async () => []) }));
vi.mock('../services/brief-materials.js', () => ({ materialsForBrief: vi.fn() }));
vi.mock('../services/composition-adjust.js', () => ({ adjustComposition: vi.fn(async ({ html }) => html) }));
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

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z4s0AAAAASUVORK5CYII=', 'base64');
let app, dir, projectId, first, second;
const upload = async name => (await request(app).post(`/api/projects/${projectId}/assets/upload?name=${name}`).set('Content-Type', 'application/octet-stream').send(png)).body;
async function make(prompt) {
  const { videoId } = (await request(app).post('/api/video/generate').send({ prompt, options: { projectId, duration: 5, width: 720, height: 1280 } })).body;
  await vi.waitFor(async () => expect((await request(app).get(`/api/video/${videoId}/status`)).body.status).toBe('composition_ready'), { timeout: 8000 });
  const status = (await request(app).get(`/api/video/${videoId}/status`)).body;
  const version = (await request(app).get(`/api/projects/${projectId}/versions`)).body.find(item => item.videoId === videoId);
  return { status, version };
}
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'brief-materials-'));
  process.env.DB_PATH = path.join(dir, 'db.sqlite'); process.env.STUDIO_DIR = path.join(dir, 'studio');
  vi.mocked(composeFromPrompt).mockResolvedValue(html);
  const { default: video } = await import('./video.js'); const { default: projects } = await import('./projects.js');
  app = express(); app.use(express.json()); app.use('/api/video', video); app.use('/api/projects', projects);
  projectId = (await request(app).post('/api/projects').send({ name: 'Materiale' })).body.id;
  first = await upload('secretara-1'); second = await upload('secretara-2');
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

describe('materials asked for in the brief', () => {
  it('joins them to the version, requires them and shows what was chosen', async () => {
    vi.mocked(materialsForBrief).mockResolvedValue({ assets: [first], found: [{ asset: second, purpose: 'fundal' }], problems: [] });
    const { status, version } = await make('Un colaj cu secretarele');
    expect(vi.mocked(materialsForBrief).mock.calls.at(-1)[0]).toMatchObject({ projectId, brief: 'Un colaj cu secretarele', skip: [], orientation: 'portrait' });
    expect(version.prompt).toBe('Un colaj cu secretarele');
    expect(version.assets.map(item => item.name)).toEqual(['secretara-1', 'secretara-2']);
    const [prompt, options] = vi.mocked(composeFromPrompt).mock.calls.at(-1);
    expect(prompt).toContain('The request asks for these 2 materials');
    expect(prompt).toContain(`- secretara-2 (image): media/${second.id}.png — fundal`);
    expect(options.projectAssets).toHaveLength(2);
    expect(vi.mocked(useMaterials).mock.calls.at(-1)[0].required.map(item => item.id)).toEqual([first.id, second.id]);
    expect(status.debugInfo.brief_materials).toEqual({ project: ['secretara-1'], stock: ['secretara-2'] });
    expect(status.warnings).toEqual([]);
  }, 15000);
  it('gives an adjustment the materials it asks for, and replaces invented file names', async () => {
    vi.mocked(materialsForBrief).mockResolvedValue({ assets: [], found: [], problems: [] });
    const { version: parent } = await make('fără materiale');
    const extra = await upload('secretara-noua');
    vi.mocked(rewriteBrief).mockImplementation(async ({ brief }) => brief);
    vi.mocked(materialsForBrief).mockResolvedValue({ assets: [extra], found: [], problems: [] });
    // The first answer names a file that does not exist; the repair names the real one.
    vi.mocked(adjustComposition).mockImplementationOnce(async ({ html: input }) => input.replace('</section>', '<img src="media/secretary_1.jpg"></section>'))
      .mockImplementationOnce(async ({ html: input }) => input.replace('media/secretary_1.jpg', `media/${extra.id}.png`));
    const { videoId } = (await request(app).post(`/api/video/${parent.videoId}/adjust`).send({ projectId, parentVersionId: parent.id, instruction: 'pune imaginile cu secretare' })).body;
    await vi.waitFor(async () => { const { body } = await request(app).get(`/api/video/${videoId}/status`); expect(body.status, `${body.error} ${body.progress.message}`).toBe('composition_ready'); }, { timeout: 8000 });
    expect(vi.mocked(materialsForBrief).mock.calls.at(-1)[0]).toMatchObject({ brief: 'pune imaginile cu secretare', orientation: 'portrait' });
    const [first, repair] = vi.mocked(adjustComposition).mock.calls.map(([input]) => input).slice(-2);
    expect(first.instruction).toContain(`- secretara-noua (image): media/${extra.id}.png`);
    expect(first.assets.map(asset => asset.id)).toContain(extra.id);
    expect(repair.instruction).toContain('do not exist: media/secretary_1.jpg');
    const composition = (await request(app).get(`/api/video/${videoId}/composition`)).text;
    expect(composition).toContain(`media/${extra.id}.png`);
    expect(composition).not.toContain('secretary_1');
    const child = (await request(app).get(`/api/projects/${projectId}/versions`)).body.find(item => item.videoId === videoId);
    expect(child.assets.map(asset => asset.name)).toContain('secretara-noua');
    expect((await request(app).get(`/api/video/${videoId}/status`)).body.warnings).toEqual([]);
  }, 25000);
  it('warns about what is missing, left out or could not be chosen, and still makes the video', async () => {
    vi.mocked(materialsForBrief).mockResolvedValue({ assets: [first], found: [], problems: ['Nu am găsit în „Materiale”: logo'] });
    vi.mocked(useMaterials).mockImplementationOnce(async ({ required }) => required);
    expect((await make('cu logo')).status.warnings).toEqual([{ type: 'materials', message: 'Nu am găsit în „Materiale”: logo · 1 materiale cerute nu au ajuns în video: secretara-1' }]);
    vi.mocked(materialsForBrief).mockRejectedValue(new Error('limita Gemini'));
    expect((await make('cu orice')).status.warnings[0].message).toContain('limita Gemini');
  }, 20000);
});
