import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { composeFromPrompt } from '../services/composer.js';
import { planSurprise, rewriteBrief } from '../services/creative.js';

const html = '<!DOCTYPE html><html><head></head><body><div id="root" data-composition-id="main" data-width="720" data-height="1280" data-duration="12"><section id="a" class="clip" data-start="0" data-duration="12"><h1>Vechi</h1></section></div><script>window.__timelines={main:{}}</script></body></html>';
vi.mock('../services/composer.js', () => ({ composeFromPrompt: vi.fn(), extractDesignTokens: vi.fn(), generateTTS: vi.fn(async () => ({ text: 'fără voce în test' })), generateSubtitles: vi.fn() }));
vi.mock('../services/composition-adjust.js', () => ({ adjustComposition: vi.fn(async ({ html }) => html.replaceAll('"12"', '"15"')) }));
vi.mock('../services/creative.js', () => ({
  rewriteBrief: vi.fn(async ({ brief, instruction }) => `${brief} (actualizat: ${instruction})`),
  planSurprise: vi.fn(async () => ({ intent: 'Vânzare', concept: 'Poveste', changes: 'Alt ritm.', brief: 'Brief nou', narration: 'Text de citit', stock: [] })),
  gatherStock: vi.fn(async () => []),
  surpriseBrief: vi.fn(brief => brief),
  useMaterials: vi.fn(async () => []),
}));
vi.mock('../services/narration-script.js', () => ({
  writeScript: vi.fn(async ({ source }) => ({ voice: 'Kore', style: 'cald', segments: [{ id: 's', text: source || 'Text scris', direction: '' }] })),
  applyNarration: vi.fn(async ({ html, script }) => ({ html, script, text: script.segments[0].text, duration: 3, videoDuration: 12 })),
  readScript: vi.fn(async () => null),
  ensureNarration: vi.fn(async () => null),
}));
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

let app, dir, projectId, base;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'briefs-'));
  process.env.DB_PATH = path.join(dir, 'db.sqlite'); process.env.STUDIO_DIR = path.join(dir, 'studio'); process.env.GEMINI_API_KEY = 'test';
  vi.mocked(composeFromPrompt).mockResolvedValue(html);
  const { default: video } = await import('./video.js'); const { default: projects } = await import('./projects.js');
  app = express(); app.use(express.json()); app.use('/api/video', video); app.use('/api/projects', projects);
  projectId = (await request(app).post('/api/projects').send({ name: 'Briefuri' })).body.id;
  base = (await request(app).post('/api/video/generate').send({ prompt: 'Brief inițial', options: { projectId, duration: 12, useAudio: true, audioPrompt: 'Salut' } })).body;
  await ready(base.videoId);
});
afterAll(async () => { delete process.env.GEMINI_API_KEY; await fs.rm(dir, { recursive: true, force: true }); });

const ready = id => vi.waitFor(async () => expect((await request(app).get(`/api/video/${id}/status`)).body.status).toBe('composition_ready'), { timeout: 8000 });
const version = async id => (await request(app).get(`/api/projects/${projectId}/versions`)).body.find(item => item.id === id);
const parent = () => ({ projectId, parentVersionId: base.versionId });

describe('each version keeps its own brief and settings', () => {
  it('rewrites the brief and duration of an adjusted version only', async () => {
    const child = (await request(app).post(`/api/video/${base.videoId}/adjust`).send({ ...parent(), instruction: 'Fă-l de 15 secunde' })).body;
    await ready(child.videoId);
    expect(await version(child.versionId)).toMatchObject({ prompt: 'Brief inițial (actualizat: Fă-l de 15 secunde)', settings: { duration: 15 } });
    expect(await version(base.versionId)).toMatchObject({ prompt: 'Brief inițial', settings: { duration: 12 } });
  }, 15000);
  it('keeps the instruction in the brief when the rewrite fails', async () => {
    vi.mocked(rewriteBrief).mockRejectedValueOnce(new Error('indisponibil'));
    const child = (await request(app).post(`/api/video/${base.videoId}/adjust`).send({ ...parent(), instruction: 'Titlu albastru' })).body;
    await ready(child.videoId);
    expect((await version(child.versionId)).prompt).toBe('Brief inițial\n\nAjustare: Titlu albastru');
  }, 15000);
  it('creates a surprise version with a new brief, same format and a new script', async () => {
    const response = await request(app).post(`/api/video/${base.videoId}/surprise`).send(parent());
    expect(response.status).toBe(202);
    await ready(response.body.videoId);
    expect(await version(response.body.versionId)).toMatchObject({ parentId: base.versionId, prompt: 'Brief nou', instruction: 'Surprinde-mă: Poveste. Alt ritm.', settings: { duration: 12, width: 720, height: 1280, audioPrompt: 'Text de citit' } });
    expect(vi.mocked(composeFromPrompt).mock.calls.at(-1)[0]).toBe('Brief nou');
    expect(vi.mocked(planSurprise).mock.calls[0][0]).toMatchObject({ brief: 'Brief inițial', narration: true });
  }, 15000);
  it('opens the composition as a player page when visited directly', async () => {
    const url = `/api/video/${base.videoId}/composition`;
    const visit = await request(app).get(url).set('Sec-Fetch-Dest', 'document');
    expect(visit.status).toBe(302);
    const page = await request(app).get(visit.headers.location);
    expect(page.text).toContain(`<hyperframes-player src="${url}" controls>`);
    expect(page.text).toContain('aspect-ratio:720 / 1280');
    expect((await request(app).get(url).set('Sec-Fetch-Dest', 'iframe')).text).toContain('data-composition-id="main"');
  });
  it('stores the exact spoken words in the version', async () => {
    expect(await version(base.versionId)).toMatchObject({ settings: { audioPrompt: 'Salut', narrationStyle: 'cald', useAudio: true } });
    expect((await request(app).get(`/api/video/${base.videoId}/status`)).body.tts_text).toBe('Salut');
  });
  it('reports a failed idea on the new video and leaves the parent intact', async () => {
    vi.mocked(planSurprise).mockRejectedValueOnce(new Error('AI nu răspunde'));
    const response = await request(app).post(`/api/video/${base.videoId}/surprise`).send(parent());
    await vi.waitFor(async () => expect((await request(app).get(`/api/video/${response.body.videoId}/status`)).body).toMatchObject({ status: 'failed', error: 'AI nu răspunde' }), { timeout: 5000 });
    expect((await version(base.versionId)).prompt).toBe('Brief inițial');
  });
});
