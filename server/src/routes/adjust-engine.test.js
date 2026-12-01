import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { composeFromPrompt } from '../services/composer.js';
import { adjustComposition } from '../services/composition-adjust.js';
import { searchStock } from '../services/stock-library.js';
import { importStockAsset } from '../services/project-assets.js';

const page = `<!DOCTYPE html><html><head><script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script></head><body><div id="root" data-composition-id="main" data-start="0" data-width="720" data-height="1280" data-duration="8">
<section id="a" class="clip" data-start="0" data-duration="4" data-track-index="1" style="position:absolute; inset:0"><h1>Primul</h1></section>
<section id="b" class="clip" data-start="4" data-duration="4" data-track-index="1" style="position:absolute; inset:0"><h2>Al doilea</h2></section></div><script>window.__timelines={main:{}}</script></body></html>`;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z4s0AAAAASUVORK5CYII=', 'base64');
vi.mock('../services/composer.js', () => ({ composeFromPrompt: vi.fn(), extractDesignTokens: vi.fn(), generateTTS: vi.fn(), generateSubtitles: vi.fn() }));
vi.mock('../services/creative.js', () => ({ rewriteBrief: vi.fn(async ({ brief }) => brief), planSurprise: vi.fn(), gatherStock: vi.fn(), surpriseBrief: vi.fn(), useMaterials: vi.fn(async () => []), thumbnail: vi.fn(async () => null) }));
vi.mock('../services/brief-materials.js', () => ({ materialsForBrief: vi.fn(async () => ({ assets: [], found: [], problems: [] })) }));
vi.mock('../services/composition-adjust.js', () => ({ adjustComposition: vi.fn(async ({ html }) => html) }));
vi.mock('../services/stock-library.js', async original => ({ ...await original(), searchStock: vi.fn() }));
vi.mock('../services/project-assets.js', async original => ({ ...await original(), importStockAsset: vi.fn() }));
vi.mock('../services/engine/contact-sheet.js', () => ({ contactSheet: vi.fn(async () => Buffer.from('sheet')), sheetOrder: labels => labels.join(', ') }));
vi.mock('../services/hyperframes.js', async () => {
  const fs = await import('node:fs/promises'); const path = await import('node:path');
  class HyperFramesEngine {
    constructor(workDir) { this.workDir = workDir; }
    async init() { await fs.mkdir(this.workDir, { recursive: true }); }
    async writeComposition(value) { await fs.writeFile(path.join(this.workDir, 'index.html'), value); }
    async lint() { return { ok: true }; }
    async lintFindings() { return { checked: true, findings: [] }; }
  }
  return { HyperFramesEngine, createEngine: vi.fn() };
});

let app, dir, projectId, parent, secretary, otherAsset, counter = 0;
const upload = async (project, name) => (await request(app).post(`/api/projects/${project}/assets/upload?name=${name}`).set('Content-Type', 'application/octet-stream').send(png)).body;
const status = async videoId => (await request(app).get(`/api/video/${videoId}/status`)).body;
const finished = async videoId => {
  await vi.waitFor(async () => expect((await status(videoId)).status).not.toBe('generating'), { timeout: 10000, interval: 50 });
  return status(videoId);
};
/** A scripted model: each step gets the request and names the calls to make. */
function model(...steps) {
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const results = body.input.filter(step => step.type === 'function_result');
    const step = steps.shift();
    if (!step) return { ok: false, status: 400, json: async () => ({ error: { message: 'script over' } }) };
    const calls = step(results.map(item => item.result[0].text), body);
    return { ok: true, status: 200, json: async () => ({ status: 'requires_action', usage: { total_tokens: 1000 },
      steps: calls.map(([name, args]) => ({ type: 'function_call', id: `c${++counter}`, name, arguments: args })) }) };
  }));
  return requests;
}
async function adjust(instruction) {
  const { body } = await request(app).post(`/api/video/${parent.videoId}/adjust`).send({ projectId, parentVersionId: parent.id, instruction });
  const result = await finished(body.videoId);
  const version = (await request(app).get(`/api/projects/${projectId}/versions`)).body.find(item => item.videoId === body.videoId);
  const composition = (await request(app).get(`/api/video/${body.videoId}/composition`)).text;
  return { result, version, composition, videoId: body.videoId };
}
const scene = inner => `<section id="b" class="clip" data-start="4" data-duration="4" data-track-index="1" style="position:absolute; inset:0">${inner}</section>`;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'adjust-engine-'));
  Object.assign(process.env, { DB_PATH: path.join(dir, 'db.sqlite'), STUDIO_DIR: path.join(dir, 'studio'), GEMINI_API_KEY: 'test', PEXELS_API_KEY: 'test', ENGINE_ADJUST: 'agent' });
  vi.mocked(composeFromPrompt).mockResolvedValue(page);
  const { default: video } = await import('./video.js'); const { default: projects } = await import('./projects.js');
  app = express(); app.use(express.json()); app.use('/api/video', video); app.use('/api/projects', projects);
  projectId = (await request(app).post('/api/projects').send({ name: 'Motor' })).body.id;
  secretary = await upload(projectId, 'secretary-phone-1');
  const other = (await request(app).post('/api/projects').send({ name: 'Altul' })).body.id;
  otherAsset = await upload(other, 'strain');
  const { videoId } = (await request(app).post('/api/video/generate').send({ prompt: 'Două scene', options: { projectId, duration: 8, width: 720, height: 1280, threeD: 'off' } })).body;
  await finished(videoId);
  parent = (await request(app).get(`/api/projects/${projectId}/versions`)).body.find(item => item.videoId === videoId);
}, 30000);
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => { delete process.env.ENGINE_ADJUST; await fs.rm(dir, { recursive: true, force: true }); });

describe('adjusting with tools', () => {
  it('finds the material, edits one scene and keeps the rest as it was', async () => {
    const requests = model(
      () => [['search_materials', { name_starts_with: 'Secretary' }]],
      () => [['view_materials', { ids: ['m1'] }]],
      () => [['add_materials', { ids: ['m1'], reason: 'cerută' }]],
      results => [['replace_scene', { scene_id: 'b', html: scene(`<img src="${results.at(-1).match(/media\/\S+\.png/)[0]}">`) }]],
      () => [['finish', { summary: 'Am pus poza.', changed_scenes: ['b'], required_materials: ['m1'] }]],
    );
    const { result, version, composition, videoId } = await adjust('în scena 2 pune imaginea secretary');
    expect(result.status, result.error).toBe('composition_ready');
    expect(result.warnings).toEqual([]);
    expect(adjustComposition).not.toHaveBeenCalled();
    expect(version.assets.map(asset => asset.name)).toEqual(['secretary-phone-1']);
    expect(composition).toContain(`media/${secretary.id}.png`);
    expect(composition).toContain('<h1>Primul</h1>');
    expect((await request(app).get(`/api/video/${videoId}/media/${secretary.id}.png`)).status).toBe(200);
    // The untouched parent stays as it was.
    expect((await request(app).get(`/api/video/${parent.videoId}/composition`)).text).toContain('Al doilea');
    expect(result.debugInfo.ai).toMatchObject({ summary: 'Am pus poza.', tokens: { calls: 5, total: 5000 }, materials: [{ name: 'secretary-phone-1', origin: 'Materiale', reason: 'cerută' }], problems: [] });
    const first = requests[0].input[0].content[0].text;
    expect(first).toContain('Project materials (1):\nm1 | image | secretary-phone-1 | uploaded');
    expect(first).not.toContain(otherAsset.id);
    const trace = JSON.parse(await fs.readFile(path.join(dir, 'studio', 'projects', projectId, 'versions', version.id, 'ai-trace.json'), 'utf8'));
    expect(trace.steps.map(step => step.tool)).toEqual(['search_materials', 'view_materials', 'add_materials', 'replace_scene', 'check', 'finish']);
  }, 20000);

  it('does not let the work end with invented files, foreign ids or unlisted changes', async () => {
    const answers = [];
    model(
      () => [['add_materials', { ids: [otherAsset.id] }], ['replace_scene', { scene_id: 'b', html: scene('<img src="media/secretary_1.jpg">') }], ['replace_text', { old_text: 'Primul', new_text: 'Schimbat' }]],
      results => { answers.push(...results); return [['finish', { summary: 'gata', changed_scenes: ['b'] }]]; },
      results => { answers.push(results.at(-1)); return [['replace_text', { old_text: '<img src="media/secretary_1.jpg">', new_text: '<h2>Curat</h2>' }], ['replace_text', { old_text: 'Schimbat', new_text: 'Primul' }], ['finish', { summary: 'reparat', changed_scenes: ['b'] }]]; },
    );
    const { result, composition } = await adjust('schimbă scena 2');
    expect(answers[0]).toBe(`ERROR: Unknown ids: ${otherAsset.id}. Use ids returned by search_materials or search_stock.`);
    expect(answers.at(-1)).toContain('[missing_files] These files do not exist: media/secretary_1.jpg');
    expect(answers.at(-1)).toContain('[unlisted_change] Scenes a changed');
    expect(result.warnings).toEqual([]);
    expect(composition).toContain('Primul');
    expect(composition).toContain('Curat');
  }, 20000);

  it('downloads stock only when it is used, and shows what it did', async () => {
    vi.mocked(searchStock).mockResolvedValue({ items: [1, 2].map(n => ({ type: 'image', id: String(n), title: `Oraș ${n}`, author: 'Ana', width: 720, height: 1280, thumbnail: 'https://images.pexels.com/x.jpg' })), hasMore: false });
    vi.mocked(importStockAsset).mockImplementation(async (project, { id }) => {
      const asset = await upload(project, `oras-${id}`);
      return { asset: { ...asset, stock: { provider: 'pexels', type: 'image', id } }, created: true };
    });
    model(
      () => [['search_stock', { type: 'image', query: 'city' }]],
      () => [['add_materials', { ids: ['s2'], reason: 'oraș' }]],
      results => [['replace_scene', { scene_id: 'b', html: scene(`<img src="${results.at(-1).match(/media\/\S+\.png/)[0]}">`) }], ['finish', { summary: 'ok', changed_scenes: ['b'] }]],
    );
    const { result, version } = await adjust('caută pe Pexels o imagine cu un oraș pentru scena 2');
    expect(vi.mocked(searchStock).mock.calls.at(-1)[0]).toMatchObject({ type: 'image', query: 'city', orientation: 'portrait' });
    expect(vi.mocked(importStockAsset).mock.calls.map(call => call[1].id)).toEqual(['2']);
    expect(version.assets.map(asset => asset.name)).toEqual(['oras-2']);
    expect(result.debugInfo.ai.materials).toEqual([{ name: 'oras-2', origin: 'pexels', reason: 'oraș' }]);
    expect(result.warnings).toEqual([]);
  }, 20000);

  it('does not search when the request wants only its own materials', async () => {
    vi.mocked(searchStock).mockClear();
    const answers = [];
    const requests = model(() => [['search_stock', { type: 'image', query: 'city' }]], results => { answers.push(results.at(-1)); return [['finish', { summary: 'nu am ce schimba', changed_scenes: [] }]]; });
    const { result } = await adjust('folosește doar materialele mele');
    expect(searchStock).not.toHaveBeenCalled();
    expect(requests[0].input[0].content[0].text).toContain('No new footage may be searched');
    expect(answers[0]).toContain('turned off');
    expect(result.warnings).toEqual([{ type: 'quality', message: 'Compoziția nu a fost modificată: nu am ce schimba' }]);
  }, 20000);

  it('keeps the best attempt with a warning when the checks keep failing', async () => {
    const broken = () => [['finish', { summary: 'tot așa', changed_scenes: ['b'] }]];
    model(() => [['replace_scene', { scene_id: 'b', html: scene('<img src="media/lipsa.jpg">') }]], broken, broken, broken);
    const { result, composition } = await adjust('pune o imagine');
    expect(result.status).toBe('composition_ready');
    expect(composition).toContain('media/lipsa.jpg');
    expect(result.warnings).toEqual([expect.objectContaining({ type: 'quality', message: expect.stringContaining('media/lipsa.jpg') })]);
  }, 20000);

  it('fails, and saves nothing half done, when the model stops before finishing', async () => {
    model(() => [['replace_text', { old_text: 'Al doilea', new_text: 'Neterminat' }]]);
    const { result, composition } = await adjust('schimbă titlul');
    expect(result.status).toBe('failed');
    expect(result.error).toContain('script over');
    expect(composition).not.toContain('Neterminat');
  }, 20000);
});
