import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { composeFromPrompt } from '../services/composer.js';
import { DIRECTIONS } from '../services/art-direction.js';

const html = '<!DOCTYPE html><html><head></head><body><div id="root" data-composition-id="main" data-width="1280" data-height="720" data-duration="5"><section id="a" class="clip" data-start="0" data-duration="5"><h1>T</h1></section></div><script>window.__timelines={main:{}}</script></body></html>';
vi.mock('../services/composer.js', () => ({ composeFromPrompt: vi.fn(), extractDesignTokens: vi.fn(), generateTTS: vi.fn(), generateSubtitles: vi.fn() }));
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

let app, dir, projectId;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'look-'));
  process.env.DB_PATH = path.join(dir, 'db.sqlite'); process.env.STUDIO_DIR = path.join(dir, 'studio');
  vi.mocked(composeFromPrompt).mockResolvedValue(html);
  const { default: video } = await import('./video.js'); const { default: projects } = await import('./projects.js');
  app = express(); app.use(express.json()); app.use('/api/video', video); app.use('/api/projects', projects);
  projectId = (await request(app).post('/api/projects').send({ name: 'Stil' })).body.id;
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

async function make(options = {}) {
  const { videoId } = (await request(app).post('/api/video/generate').send({ prompt: 'Un video', options: { projectId, duration: 5, ...options } })).body;
  await vi.waitFor(async () => expect((await request(app).get(`/api/video/${videoId}/status`)).body.status).toBe('composition_ready'), { timeout: 8000 });
  const status = (await request(app).get(`/api/video/${videoId}/status`)).body;
  const version = (await request(app).get(`/api/projects/${projectId}/versions`)).body.find(item => item.videoId === videoId);
  return { chosen: version.settings.artDirection, sent: vi.mocked(composeFromPrompt).mock.calls.at(-1)[1].artDirection, label: status.debugInfo.art_direction };
}

describe('the look of a new video', () => {
  it('changes from one generation to the next, whatever the request claims', async () => {
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await make({ artDirection: 'retro' }));
    expect(new Set(results.map(result => result.chosen)).size).toBe(6);
    for (const result of results) {
      expect(result.sent).toBe(result.chosen);
      expect(result.label).toBe(DIRECTIONS.find(item => item.id === result.chosen).label);
    }
  }, 30000);
  it('keeps a chosen direction, and adds none to a described style', async () => {
    expect((await make({ artStyle: 'swiss' })).chosen).toBe('swiss');
    expect((await make({ artStyle: 'swiss' })).chosen).toBe('swiss');
    expect(await make({ creativeStyle: 'cald, minimalist' })).toEqual({ chosen: null, sent: null, label: undefined });
    expect((await make({ artStyle: 'none' })).chosen).toBeNull();
  }, 30000);
});
