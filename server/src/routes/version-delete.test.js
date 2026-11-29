import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

let app, dir, projects, versions, getDb, saveAndClose, studio;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'delete-'));
  process.env.DB_PATH = path.join(dir, 'db.sqlite'); process.env.STUDIO_DIR = path.join(dir, 'studio');
  ({ default: projects } = await import('./projects.js'));
  versions = await import('../services/version-pipeline.js');
  ({ getDb, saveAndClose } = await import('../services/video-db.js'));
  studio = await import('../services/studio-store.js');
  app = express(); app.use(express.json()); app.use('/api/projects', projects);
});
afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });

async function create(projectId, parent, status = 'ready') {
  const videoId = randomUUID();
  const version = await versions.createPipelineVersion({ projectId, videoId, prompt: 'Brief', parentId: parent?.id || null });
  const folder = path.join(studio.projectDir(projectId), 'versions', version.id, 'composition');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'index.html'), '<html></html>');
  const db = await getDb();
  db.run('INSERT INTO videos (id,prompt,status,composition_path) VALUES (?,?,?,?)', [videoId, 'Brief', status, folder]);
  await saveAndClose(db);
  return { ...version, folder };
}
const videoExists = async id => {
  const db = await getDb();
  try { const statement = db.prepare('SELECT id FROM videos WHERE id = ?'); statement.bind([id]); const found = statement.step(); statement.free(); return found; } finally { db.close(); }
};
const list = async projectId => (await request(app).get(`/api/projects/${projectId}/versions`)).body;
const remove = (projectId, id) => request(app).delete(`/api/projects/${projectId}/versions/${id}`);

describe('deleting a version', () => {
  it('removes its files and video, relinks children and keeps the numbers', async () => {
    const project = (await request(app).post('/api/projects').send({ name: 'Ștergere' })).body;
    const first = await create(project.id), second = await create(project.id, first), third = await create(project.id, second);
    expect((await remove(project.id, second.id)).status).toBe(200);
    await expect(fs.access(second.folder)).rejects.toThrow();
    await fs.access(third.folder);
    expect(await videoExists(second.videoId)).toBe(false);
    expect(await videoExists(third.videoId)).toBe(true);
    const left = await list(project.id);
    expect(left.map(v => v.number).sort()).toEqual([1, 3]);
    expect(left.find(v => v.id === third.id).parentId).toBe(first.id);
    // A deleted number is never given to a new version.
    await remove(project.id, third.id);
    expect((await create(project.id, first)).number).toBe(4);
  });
  it('numbers versions saved before numbers existed', async () => {
    const project = (await request(app).post('/api/projects').send({ name: 'Vechi' })).body;
    const a = await create(project.id), b = await create(project.id), c = await create(project.id);
    await studio.studioWrite(data => { const p = data.projects.find(item => item.id === project.id); delete p.lastVersionNumber;
      data.versions.filter(v => v.projectId === project.id).forEach((v, i) => { delete v.number; v.createdAt = `2026-01-0${i + 1}`; }); });
    await remove(project.id, a.id);
    expect((await list(project.id)).map(v => [v.id, v.number])).toEqual([[c.id, 3], [b.id, 2]]);
  });
  it('waits while the version or a child is still being made', async () => {
    const project = (await request(app).post('/api/projects').send({ name: 'Ocupat' })).body;
    const parent = await create(project.id);
    await create(project.id, parent, 'generating');
    expect((await remove(project.id, parent.id)).status).toBe(409);
    expect(await videoExists(parent.videoId)).toBe(true);
    expect((await remove(project.id, randomUUID())).status).toBe(404);
  });
});
