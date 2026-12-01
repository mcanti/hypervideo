import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { searchStock } from '../services/stock-library.js';
import { importStockAsset } from '../services/project-assets.js';
import { materialsForBrief } from '../services/brief-materials.js';
import { planSurprise } from '../services/creative.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z4s0AAAAASUVORK5CYII=', 'base64');
vi.mock('../services/composer.js', async original => ({ ...await original(), composeFromPrompt: vi.fn() }));
vi.mock('../services/creative.js', async original => ({ ...await original(), planSurprise: vi.fn(), thumbnail: vi.fn(async () => null) }));
vi.mock('../services/brief-materials.js', () => ({ materialsForBrief: vi.fn() }));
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

const section = (index, start, duration, inner) => `<section id="scene-${index}" class="clip" data-start="${start}" data-duration="${duration}" data-track-index="1" style="position:absolute; inset:0">${inner}</section>`;
const document = (...sections) => `<!DOCTYPE html><html><head><script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script></head><body><div id="root" data-composition-id="main" data-start="0" data-width="720" data-height="1280" data-duration="8" style="position:relative">${sections.join('')}</div><script>window.__timelines={main:{}}</script></body></html>`;
const media = body => [...new Set(JSON.stringify(body.input[0]).match(/media\/[0-9a-f-]+\.png/g) || [])];
const scene = (duration, materials, text, extra = {}) => ({ duration, visual: 'poză mare', materials, text, ...extra });

let app, dir, projectId, counter = 0;
const upload = async (project, name) => (await request(app).post(`/api/projects/${project}/assets/upload?name=${name}`).set('Content-Type', 'application/octet-stream').send(png)).body;
const status = async videoId => (await request(app).get(`/api/video/${videoId}/status`)).body;
const finished = async videoId => {
  await vi.waitFor(async () => expect((await status(videoId)).status).not.toBe('generating'), { timeout: 10000, interval: 50 });
  return status(videoId);
};
const versionOf = async videoId => (await request(app).get(`/api/projects/${projectId}/versions`)).body.find(item => item.videoId === videoId);
/** A scripted model: planner and editor steps name tool calls, the author's step returns text. */
function model(...steps) {
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (!String(url).endsWith('/interactions')) return { ok: false, status: 400, json: async () => ({}) };
    const body = JSON.parse(init.body);
    requests.push(body);
    const step = steps.shift();
    if (!step) return { ok: false, status: 400, json: async () => ({ error: { message: 'script over' } }) };
    const results = body.input.filter(item => item.type === 'function_result').map(item => item.result[0].text);
    const answer = step(body, results);
    const value = typeof answer === 'string' ? { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: answer }] }] }
      : Array.isArray(answer) ? { status: 'requires_action', steps: answer.map(([name, args]) => ({ type: 'function_call', id: `c${++counter}`, name, arguments: args })) } : answer;
    return { ok: true, status: 200, json: async () => ({ usage: { total_tokens: 1000 }, ...value }) };
  }));
  return requests;
}
async function generate(prompt, options = {}) {
  const { videoId } = (await request(app).post('/api/video/generate').send({ prompt, options: { projectId, duration: 8, width: 720, height: 1280, threeD: 'off', ...options } })).body;
  const result = await finished(videoId);
  return { videoId, result, version: await versionOf(videoId), composition: (await request(app).get(`/api/video/${videoId}/composition`)).text };
}

let first, second;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'generate-engine-'));
  Object.assign(process.env, { DB_PATH: path.join(dir, 'db.sqlite'), STUDIO_DIR: path.join(dir, 'studio'), GEMINI_API_KEY: 'test', PEXELS_API_KEY: 'test', ENGINE: 'agent' });
  const { default: video } = await import('./video.js'); const { default: projects } = await import('./projects.js');
  app = express(); app.use(express.json()); app.use('/api/video', video); app.use('/api/projects', projects);
  projectId = (await request(app).post('/api/projects').send({ name: 'Motor' })).body.id;
  first = await upload(projectId, 'telefon-1'); second = await upload(projectId, 'telefon-2');
}, 30000);
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => { delete process.env.ENGINE; await fs.rm(dir, { recursive: true, force: true }); });

describe('generating with tools', () => {
  it('plans with materials and stock, writes from the plan and reports what it did', async () => {
    vi.mocked(searchStock).mockResolvedValue({ items: [{ type: 'image', id: '7', title: 'Oraș', author: 'Ana', width: 720, height: 1280, thumbnail: 'https://images.pexels.com/x.jpg' }], hasMore: false });
    vi.mocked(importStockAsset).mockImplementation(async project => ({ asset: await upload(project, 'oras'), created: true }));
    const requests = model(
      () => [['search_stock', { type: 'image', query: 'city' }]],
      // The first plan is too long.
      () => [['submit_plan', { use_3d: false, scenes: [scene(6, ['m1'], ['Salut']), scene(6, ['s1'], [])] }]],
      () => [['submit_plan', { use_3d: false, exact_counts: [{ scene: 1, count: 1 }], scenes: [scene(4, ['m1'], ['Salut'], { why: 'telefon' }), scene(4, ['s1'], [], { text_free: true })] }]],
      body => { const [a, b] = media(body); return `\`\`\`html\n${document(section(0, 0, 4, `<h1>Salut</h1><img src="${a}">`), section(1, 4, 4, `<img src="${b}">`))}\n\`\`\``; },
    );
    const { result, version, composition } = await generate('Reclamă cu telefon, caută pe Pexels un oraș');
    expect(result.status, result.error).toBe('composition_ready');
    expect(result.warnings).toEqual([]);
    expect(materialsForBrief).not.toHaveBeenCalled();
    expect(version.assets.map(asset => asset.name)).toEqual(['telefon-1', 'oras']);
    expect(composition).toContain(`media/${first.id}.png`);
    expect(composition).not.toContain(second.id);
    expect(requests[2].input.at(-1).result[0].text).toContain('add up to 12 s');
    const author = requests.at(-1);
    expect(author.model).toBe('gemini-3.8-flash');
    expect(author.tools).toBeUndefined();
    expect(author.system_instruction).toContain('HyperFrames composition expert');
    expect(author.input[0].content[0].text).toContain('NO TEXT AT ALL in this scene');
    expect(author.input[0].content[0].text).not.toContain(second.id);
    expect(result.debugInfo.ai).toMatchObject({ tokens: { calls: 4, total: 4000 }, materials: [{ name: 'telefon-1', origin: 'Materiale', reason: 'telefon' }, { name: 'oras', origin: 'stock' }], problems: [] });
    expect(result.debugInfo.ai.steps.map(step => step.tool)).toEqual(['search_stock', 'submit_plan', 'submit_plan', 'write_composition', 'check']);
  }, 20000);

  it('has what the writer got wrong corrected', async () => {
    const requests = model(
      () => [['submit_plan', { use_3d: false, scenes: [scene(4, ['m1', 'm2'], ['Unu']), scene(4, [], [], { text_free: true })] }]],
      body => document(section(0, 0, 4, `<h1>Unu</h1><img src="${media(body)[0]}">`), section(1, 4, 4, '<p>Text nedorit</p>')),
      body => { const [, b] = media(body); return [['replace_text', { old_text: '<h1>Unu</h1>', new_text: `<h1>Unu</h1><img src="${b}">` }], ['replace_text', { old_text: '<p>Text nedorit</p>', new_text: '<div></div>' }], ['finish', { summary: 'reparat', changed_scenes: ['scene-0', 'scene-1'] }]]; },
    );
    const { result, composition } = await generate('Două imagini');
    expect(result.status, result.error).toBe('composition_ready');
    expect(requests[2].input[0].content[0].text).toContain('[unused_materials]');
    expect(requests[2].input[0].content[0].text).toContain('[text_in_text_free_scene]');
    expect(requests[2].tools.map(tool => tool.name)).toEqual(['replace_text', 'replace_scene', 'rewrite_document', 'finish']);
    expect(result.warnings).toEqual([]);
    expect(composition).toContain(`media/${first.id}.png`);
    expect(composition).not.toContain('Text nedorit');
  }, 20000);

  it('keeps the video with a warning when the correction is not possible', async () => {
    model(() => [['submit_plan', { use_3d: false, scenes: [scene(8, ['m1'], [])] }]], () => document(section(0, 0, 8, '<img src="media/inventat.png">')));
    const { result } = await generate('O imagine');
    expect(result.status).toBe('composition_ready');
    expect(result.warnings).toEqual([expect.objectContaining({ type: 'quality', message: expect.stringContaining('media/inventat.png') })]);
    expect(result.debugInfo.ai.problems.length).toBeGreaterThan(0);
  }, 20000);

  it('fails clearly when the composition comes back cut off', async () => {
    const requests = model(() => [['submit_plan', { use_3d: false, scenes: [scene(8, [], ['x'])] }]], () => '<!DOCTYPE html><html><body><div id="root"', () => ({ status: 'incomplete', steps: [] }));
    const { result } = await generate('Orice');
    expect(result.status).toBe('failed');
    expect(result.error).toContain('incompletă');
    expect(requests).toHaveLength(3);
  }, 20000);

  it('takes the last plan as far as it can be used', async () => {
    const wrong = () => [['submit_plan', { use_3d: false, scenes: [scene(3, ['m1', 'm99'], ['A'])] }]];
    const requests = model(...Array(8).fill(wrong), body => document(section(0, 0, 8, `<h1>A</h1><img src="${media(body)[0]}">`)));
    const { result } = await generate('Plan greșit');
    expect(result.status, result.error).toBe('composition_ready');
    expect(requests[7].generation_config.tool_choice.allowed_tools.tools).toEqual(['submit_plan']);
    expect(result.warnings[0].message).toContain('Unknown ids: m99');
  }, 20000);

  it('makes a surprise version from one plan', async () => {
    model(() => [['submit_plan', { use_3d: false, scenes: [scene(8, [], ['Bază'])] }]], () => document(section(0, 0, 8, '<h1>Bază</h1>')));
    const parent = await generate('Video de bază');
    const requests = model(
      () => [['submit_plan', { use_3d: false, concept: 'Concept nou', intent: 'scop', changes: 'altfel', brief: 'Brief nou', scenes: [scene(8, ['m2'], ['Nou'], { title: 'Deschidere' })] }]],
      body => document(section(0, 0, 8, `<h1>Nou</h1><img src="${media(body)[0]}">`)),
    );
    const { body } = await request(app).post(`/api/video/${parent.videoId}/surprise`).send({ projectId, parentVersionId: parent.version.id });
    const result = await finished(body.videoId);
    expect(result.status, result.error).toBe('composition_ready');
    expect(planSurprise).not.toHaveBeenCalled();
    expect(requests).toHaveLength(2);
    expect(requests[0].input[0].content[0].text).toContain('On-screen text of the current video, scene by scene:\n1. (8s) Bază');
    const version = await versionOf(body.videoId);
    expect(version.instruction).toBe('Surprinde-mă: Concept nou. altfel');
    expect(version.prompt).toContain('Brief nou');
    // Ids follow the names: m1 is the stock photo of the first test, m2 the first phone.
    expect(version.prompt).toContain(`- @[telefon-1](${first.id}) (image): Deschidere`);
    expect(result.debugInfo.surprise.concept).toBe('Concept nou');
    expect(result.warnings).toEqual([]);
  }, 25000);
});
