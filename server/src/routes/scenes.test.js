import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

let app, dir, workDir;
const projectId = '11111111-1111-4111-8111-111111111111', videoId = '22222222-2222-4222-8222-222222222222';
const html = '<!DOCTYPE html><html><head></head><body><div id="root" data-composition-id="main" data-width="1280" data-height="720" data-duration="4"><section id="a" class="clip" data-start="0" data-duration="4"><h1>Vechi</h1></section></div></body></html>';

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'scenes-'));
  process.env.DB_PATH = path.join(dir, 'db.sqlite'); process.env.STUDIO_DIR = path.join(dir, 'studio');
  workDir = path.join(dir, 'composition');
  await fs.mkdir(workDir, { recursive: true });
  await fs.writeFile(path.join(workDir, 'index.html'), html);
  const { studioWrite } = await import('../services/studio-store.js');
  await studioWrite(data => {
    data.projects.push({ id: projectId, name: 'P', updatedAt: '' });
    data.versions.push({ id: '33333333-3333-4333-8333-333333333333', projectId, videoId, parentId: null, prompt: 'Brief', instruction: '', settings: {}, assets: [] });
  });
  const { getDb, saveAndClose } = await import('../services/video-db.js');
  const db = await getDb();
  db.run("INSERT INTO videos (id,prompt,status,composition_path) VALUES (?,'Brief','ready',?)", [videoId, workDir]);
  await saveAndClose(db);
  const { default: router } = await import('./scenes.js');
  app = express(); app.use(express.json()); app.use('/api/scenes', router);
});
afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });

describe('scene routes', () => {
  const edits = { scenes: [{ id: 'a', duration: 6 }], texts: [{ sceneId: 'a', index: 0, original: 'Vechi', value: 'Nou' }] };
  it('previews without saving', async () => {
    const response = await request(app).post(`/api/scenes/${videoId}/draft`).send(edits);
    expect(response.status).toBe(200);
    expect(response.body.html).toContain(`<base href="/api/video/${videoId}/">`);
    expect(response.body.html).toContain('<h1>Nou</h1>');
    expect(await fs.readFile(path.join(workDir, 'index.html'), 'utf8')).toBe(html);
  });
  it('saves a child version and keeps the original', async () => {
    const response = await request(app).post(`/api/scenes/${videoId}/apply`).send(edits);
    expect(response.status).toBe(201);
    const saved = await request(app).get(`/api/scenes/${response.body.videoId}`);
    expect(saved.body).toMatchObject({ duration: 6, scenes: [{ title: 'Nou', duration: 6 }] });
    expect((await request(app).get(`/api/scenes/${videoId}`)).body.scenes[0].title).toBe('Vechi');
  });
  it('rejects an empty save', async () => {
    expect((await request(app).post(`/api/scenes/${videoId}/apply`).send({})).status).toBe(400);
  });
});
