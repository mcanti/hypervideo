import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const renders = [];
let finish;
vi.mock('../services/hyperframes.js', () => ({
  HyperFramesEngine: class {
    render(options) { renders.push(options); return new Promise(resolve => { finish = resolve; }); }
    async lint() { return { ok: true }; }
  },
  createEngine: vi.fn(),
}));
vi.mock('../services/narration-script.js', async original => ({ ...await original(), ensureNarration: vi.fn(async () => null) }));

let app, dir, previous, workDir, output;
const id = '66666666-6666-4666-8666-666666666666';
const html = '<!DOCTYPE html><html><head></head><body><div id="root" data-composition-id="main" data-width="720" data-height="1280" data-duration="4"></div></body></html>';
const status = async () => (await request(app).get(`/api/video/${id}/status`)).body;
const until = value => vi.waitFor(async () => expect((await status()).status).toBe(value), { timeout: 5000 });
const start = body => request(app).post(`/api/video/${id}/render`).send(body);

beforeAll(async () => {
  previous = { DB_PATH: process.env.DB_PATH, STUDIO_DIR: process.env.STUDIO_DIR };
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'render-'));
  process.env.DB_PATH = path.join(dir, 'db.sqlite'); process.env.STUDIO_DIR = path.join(dir, 'studio');
  workDir = path.join(dir, 'composition'); output = path.join(dir, 'out.mp4');
  await fs.mkdir(workDir, { recursive: true });
  await fs.writeFile(path.join(workDir, 'index.html'), html);
  await fs.writeFile(output, 'mp4');
  const { default: router } = await import('./video.js');
  app = express(); app.use(express.json()); app.use('/api/video', router);
});
beforeEach(async () => {
  renders.length = 0;
  const { getDb, saveAndClose } = await import('../services/video-db.js');
  const db = await getDb();
  db.run('DELETE FROM videos');
  db.run("INSERT INTO videos (id,prompt,status,quality,composition_path) VALUES (?,'p','composition_ready','draft',?)", [id, workDir]);
  await saveAndClose(db);
});
afterAll(async () => {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await fs.rm(dir, { recursive: true, force: true });
});

describe('rendering with options', () => {
  it('uses the defaults without options and refuses values the renderer cannot do', async () => {
    for (const body of [{ fps: 45 }, { quality: 'ultra' }, { scale: 4 }, { fps: '60' }]) expect((await start(body)).status, JSON.stringify(body)).toBe(400);
    expect((await status()).status).toBe('composition_ready');
    expect((await start({})).status).toBe(202);
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    expect(renders[0]).toMatchObject({ quality: 'draft', fps: 30 });
    expect(renders[0].resolution).toBeUndefined();
    finish({ ok: true, outputPath: output });
    await until('ready');
  });

  it('passes the chosen options on and shows the progress of the frames', async () => {
    expect((await start({ fps: 60, quality: 'delivery', scale: 2 })).status).toBe(202);
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    expect(renders[0]).toMatchObject({ quality: 'delivery', fps: 60, resolution: 'portrait-1440p' });
    renders[0].onProgress({ percent: 41, step: 'Streaming frame 55/240 (5 workers)' });
    await vi.waitFor(async () => expect((await status()).progress).toMatchObject({ step: 'rendering_video', message: '🎬 Se randează cadrul 55 din 240', pct: 41 }));
    finish({ ok: true, outputPath: output });
    await until('ready');
    expect((await status()).debugInfo.render).toMatchObject({ fps: 60, quality: 'delivery', scale: 2 });
  });

  it('keeps the composition, or the earlier MP4, when a render fails', async () => {
    await start({});
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    finish({ ok: false, error: 'Browserul s-a oprit.' });
    await until('composition_ready');
    expect((await status()).warnings).toEqual([{ type: 'render', message: 'Browserul s-a oprit.' }]);
    // The same version can be tried again, and a success clears the message.
    expect((await start({})).status).toBe(202);
    await vi.waitFor(() => expect(renders).toHaveLength(2));
    finish({ ok: true, outputPath: output });
    await until('ready');
    expect((await status()).warnings).toEqual([]);
    await start({ fps: 60 });
    await vi.waitFor(() => expect(renders).toHaveLength(3));
    finish({ ok: false, error: 'Din nou.' });
    await until('ready');
    expect((await status()).warnings).toEqual([{ type: 'render', message: 'Din nou.' }]);
    expect((await request(app).get(`/api/video/${id}/download`)).status).toBe(200);
  });
});
