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
import { rewriteBrief } from '../services/creative.js';

const html = '<!DOCTYPE html><html><head></head><body><div id="root" data-composition-id="main" data-width="1280" data-height="720" data-duration="60"><section id="a" class="clip" data-start="0" data-duration="60"><h1>Sumar</h1></section></div><script>window.__timelines={main:{}}</script></body></html>';
vi.mock('../services/composition-adjust.js', () => ({ adjustComposition: vi.fn(async ({ html }) => html) }));
vi.mock('../services/composer.js', () => ({ composeFromPrompt: vi.fn(), extractDesignTokens: vi.fn(), generateTTS: vi.fn(), generateSubtitles: vi.fn() }));
vi.mock('../services/creative.js', () => ({ rewriteBrief: vi.fn(), planSurprise: vi.fn(), gatherStock: vi.fn(), surpriseBrief: vi.fn(), useMaterials: vi.fn(async () => []) }));
vi.mock('../services/narration-script.js', () => ({
  writeScript: vi.fn(async () => ({ voice: 'Kore', style: '', segments: [{ id: 's', text: 'Text', direction: '' }] })),
  applyNarration: vi.fn(async ({ workDir, html, script }) => {
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(`${workDir}/audio`, { recursive: true }); await writeFile(`${workDir}/audio/narration.wav`, 'wav');
    return { html, script, text: 'Text', duration: 3, videoDuration: 60 };
  }),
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
let app, dir, projectId, source, video, mention;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z4s0AAAAASUVORK5CYII=', 'base64');
const mp4 = Buffer.concat([Buffer.from('000000206674797069736f6d', 'hex'), Buffer.alloc(40)]);
const upload = async (name, body) => (await request(app).post(`/api/projects/${projectId}/assets/upload?name=${name}`).set('Content-Type', 'application/octet-stream').send(body)).body;
const addVideo = (settings = { rights: true }, url = link, project = projectId) => request(app).post(`/api/projects/${project}/assets/youtube`).send({ url, settings });
const choose = settings => request(app).patch(`/api/projects/${projectId}/assets/${video.id}`).send({ youtube: settings });
const generate = (prompt, options = {}) => request(app).post('/api/video/generate').send({ prompt, options: { projectId, duration: 10, ...options } });
const ready = id => vi.waitFor(async () => expect((await request(app).get(`/api/video/${id}/status`)).body.status).toBe('composition_ready'), { timeout: 8000 });
const versions = async (project = projectId) => (await request(app).get(`/api/projects/${project}/versions`)).body;
const library = async (project = projectId) => (await request(app).get(`/api/projects/${project}`)).body.assets;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'recap-'));
  process.env.DB_PATH = path.join(dir, 'db.sqlite'); process.env.STUDIO_DIR = path.join(dir, 'studio'); process.env.GEMINI_API_KEY = 'test';
  vi.stubGlobal('fetch', vi.fn(async url => String(url).includes('dQw4w9WgXcQ') ? new Response('', { status: 404 }) : new Response(JSON.stringify({ title: 'Titlul $1 [sursei]', author_name: 'Autor' }))));
  vi.mocked(composeFromPrompt).mockResolvedValue(html);
  const { default: videoRoutes } = await import('./video.js'); const { default: projects } = await import('./projects.js');
  app = express(); app.use(express.json()); app.use('/api/video', videoRoutes); app.use('/api/projects', projects);
  projectId = (await request(app).post('/api/projects').send({ name: 'Sumar' })).body.id;
  source = await upload('interviu', mp4);
  const frame = await upload('cadru', png);
  vi.mocked(prepareSummary).mockResolvedValue({ url: link, title: 'Titlul sursei', author: 'Autor', summary: 'Rezumat', width: 1280, height: 720, consumption: { frames: 12, tokens: { total: 1 }, part: null },
    moments: [{ idea: 'Idee principală', shows: 'ecran', kind: 'frame', start: 1, end: 5, asset: frame }] });
});
afterAll(async () => { vi.unstubAllGlobals(); delete process.env.GEMINI_API_KEY; await fs.rm(dir, { recursive: true, force: true }); });

describe('YouTube materials', () => {
  it('adds a video to the materials once, as a link without a file', async () => {
    expect((await addVideo({ rights: true }, 'https://example.com/v')).status).toBe(400);
    expect((await addVideo({ rights: true }, 'https://youtu.be/dQw4w9WgXcQ')).body.error).toContain('nu este disponibil');
    expect((await addVideo({ rights: true, from: 'abc' })).body.error).toContain('Interval invalid');
    expect((await addVideo({ rights: true }, link, '11111111-1111-4111-8111-111111111111')).status).toBe(404);
    const first = await addVideo({ rights: true }, 'https://youtu.be/PmkWP0muTqI?si=x');
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ kind: 'youtube', name: 'Titlul $1 [sursei]', url: link, size: 0, youtube: { url: link, author: 'Autor', rights: true, narration: true, duration: 60, from: '', to: '', frames: 100 } });
    const again = await addVideo({ rights: true, duration: 90 });
    expect([again.status, again.body.id, again.body.youtube.duration]).toEqual([200, first.body.id, 90]);
    video = again.body; mention = `@[Titlul sursei](${video.id})`;
    expect((await library()).filter(asset => asset.kind === 'youtube')).toHaveLength(1);
    expect((await request(app).get(`/api/projects/${projectId}/assets/${video.id}/file`)).status).toBe(404);
  });

  it('changes the saved choices, only for a YouTube material', async () => {
    expect((await choose({ rights: true, from: '2:00', to: '1:00' })).status).toBe(400);
    expect((await request(app).patch(`/api/projects/${projectId}/assets/${source.id}`).send({ youtube: { rights: true } })).status).toBe(404);
    expect((await request(app).patch(`/api/projects/${projectId}/assets/${video.id}`).send({})).status).toBe(400);
    const saved = await choose({ rights: true, narration: false, duration: 45, from: '1:00:00', to: '1:10:00', frames: 40 });
    expect(saved.body).toMatchObject({ name: 'Titlul $1 [sursei]', youtube: { url: link, author: 'Autor', duration: 45, frames: 40 } });
  });
});

describe('generating a recap', () => {
  it('asks for the video to be a material, and for its rights confirmation', async () => {
    const loose = await generate(`Creează un sumar de la ${link}`, { sourceRights: true });
    expect([loose.status, loose.body.error]).toEqual([400, expect.stringContaining('Materiale')]);
    expect((await request(app).post('/api/video/generate').send({ prompt: `sumar ${link}`, options: { sourceRights: true } })).status).toBe(400);
    await choose({ rights: false });
    // The material decides, not the request.
    const unconfirmed = await generate(`sumar al ${mention}`, { sourceRights: true });
    expect([unconfirmed.status, unconfirmed.body.error]).toEqual([400, expect.stringContaining('dreptul')]);
    const clip = await generate(`sumar al @[interviu](${source.id})`, { sourceRights: 'true' });
    expect(clip.status).toBe(400);
    expect(await versions()).toEqual([]);
    expect(prepareSummary).not.toHaveBeenCalled();
  });

  it('uses the choices saved with the material', async () => {
    await choose({ rights: true, narration: true, duration: 45, from: '1:00:00', to: '1:10:00', frames: 40 });
    const response = await generate(`Rezumă ${mention}`, { useAudio: false, audioPrompt: 'script vechi', sourceFrom: '5:00', sourceFrames: 100 });
    expect(response.status).toBe(202);
    await ready(response.body.videoId);
    expect(vi.mocked(prepareSummary).mock.calls[0][0]).toMatchObject({ projectId, source: { url: link }, seconds: 45, range: { start: 3600, end: 4200 }, maxFrames: 40 });
    expect(vi.mocked(writeScript)).toHaveBeenCalled();
    const [version] = await versions();
    expect(version.settings.useAudio).toBe(true);
    // The earlier script is dropped: the narration is written from the source.
    expect(vi.mocked(composeFromPrompt).mock.calls.at(-1)[1]).toMatchObject({ duration: 45, audioPrompt: '' });
    const status = (await request(app).get(`/api/video/${response.body.videoId}/status`)).body;
    expect(status.debugInfo.source_video.consumption).toMatchObject({ frames: 12 });
  }, 15000);

  it('adds the footage to the version and tells the composer what to say, without a source footer', async () => {
    await choose({ rights: true, narration: false });
    vi.mocked(composeFromPrompt).mockClear(); vi.mocked(prepareSummary).mockClear();
    // No summary words are needed, and a pasted address is not passed on.
    const response = await generate(`Prezintă ${mention} de la ${link}`, { assetIds: [video.id] });
    expect(response.status).toBe(202);
    await ready(response.body.videoId);
    expect(vi.mocked(prepareSummary).mock.calls[0][0]).toMatchObject({ source: { url: link }, seconds: 60, range: null, maxFrames: 100 });
    const [prompt, options] = vi.mocked(composeFromPrompt).mock.calls.at(-1);
    expect(prompt).toContain('Prezintă (videoul sursă) de la (videoul sursă)');
    expect(prompt).not.toContain('youtube.com');
    expect(prompt).not.toContain(video.id);
    expect(prompt).toContain('1. Idee principală');
    expect(options.projectAssets.map(asset => asset.name)).toEqual(['cadru']);
    expect(vi.mocked(useMaterials).mock.calls.at(-1)[0].required).toHaveLength(1);
    const [version] = await versions();
    expect(version.prompt).toContain(mention);
    expect(version.assets.map(asset => asset.name)).toEqual(['cadru']);
    const composition = (await request(app).get(`/api/video/${response.body.videoId}/composition`)).text;
    expect(composition).not.toContain('Sursa:');
    expect(composition).not.toContain('www2video-source');
  }, 15000);

  it('uses an uploaded clip as the source without placing the whole clip in the video', async () => {
    vi.mocked(composeFromPrompt).mockClear(); vi.mocked(prepareSummary).mockClear();
    const response = await generate(`Fă un sumar al @[interviu](${source.id})`, { sourceRights: true, assetIds: [source.id], sourceFrom: '00:10', sourceFrames: 70 });
    await ready(response.body.videoId);
    expect(vi.mocked(prepareSummary).mock.calls[0][0]).toMatchObject({ source: { asset: { id: source.id } }, seconds: 30, range: { start: 10, end: null }, maxFrames: 70 });
    const [prompt, options] = vi.mocked(composeFromPrompt).mock.calls.at(-1);
    expect(prompt).not.toContain(source.id);
    expect(options.projectAssets.some(asset => asset.id === source.id)).toBe(false);
    expect((await generate(`sumar @[interviu](${source.id})`, { sourceRights: true, sourceTo: '0' })).body.error).toContain('Interval invalid');
  }, 15000);

  it('leaves other briefs as they were, and stops when the source cannot be used', async () => {
    vi.mocked(prepareSummary).mockClear();
    const plain = await generate(`Un video despre cursuri, cu adresa ${link} pe ecran`);
    await ready(plain.body.videoId);
    expect(prepareSummary).not.toHaveBeenCalled();
    vi.mocked(prepareSummary).mockRejectedValueOnce(new Error('YouTube blochează descărcarea.'));
    vi.mocked(composeFromPrompt).mockClear();
    const failed = await generate(`sumar ${mention}`);
    await vi.waitFor(async () => expect((await request(app).get(`/api/video/${failed.body.videoId}/status`)).body).toMatchObject({ status: 'failed', error: 'YouTube blochează descărcarea.' }), { timeout: 8000 });
    expect(composeFromPrompt).not.toHaveBeenCalled();
  }, 20000);
});

describe('a project with a YouTube material', () => {
  it('is duplicated, exported and imported with it', async () => {
    const copy = await request(app).post(`/api/projects/${projectId}/duplicate`);
    expect(copy.status).toBe(201);
    const exported = await request(app).get(`/api/projects/${projectId}/export`).buffer(true).parse((res, done) => { const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => done(null, Buffer.concat(chunks))); });
    expect(exported.status).toBe(200);
    const imported = await request(app).post('/api/projects/import').set('Content-Type', 'application/vnd.www2video.project+json').serialize(value => value).send(exported.body);
    expect(imported.status, imported.body.error).toBe(201);
    for (const id of [copy.body.id, imported.body.id]) {
      expect((await library(id)).find(asset => asset.kind === 'youtube')).toMatchObject({ name: 'Titlul $1 [sursei]', url: link, youtube: { url: link, author: 'Autor', rights: true, frames: 100 } });
    }
  }, 20000);

  it('keeps the mention through an adjustment, even after the material is removed', async () => {
    const parent = (await versions()).find(version => version.prompt.includes('Prezintă'));
    vi.mocked(rewriteBrief).mockImplementation(async ({ brief }) => brief);
    const adjust = () => request(app).post(`/api/video/${parent.videoId}/adjust`).send({ projectId, parentVersionId: parent.id, instruction: 'Titlu mai mare' });
    const first = await adjust();
    expect(first.status, first.body.error).toBe(202);
    await ready(first.body.videoId);
    expect(vi.mocked(rewriteBrief).mock.calls.at(-1)[0].assets.map(asset => asset.id)).toContain(video.id);
    expect((await request(app).delete(`/api/projects/${projectId}/assets/${video.id}`)).status).toBe(200);
    const second = await adjust();
    expect(second.status, second.body.error).toBe(202);
    await ready(second.body.videoId);
    expect((await generate(`sumar ${mention}`, { assetIds: [video.id] })).status).toBe(400);
  }, 20000);
});
