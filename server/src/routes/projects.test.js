import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import router from './projects.js';
import { isPublicAddress, detectMedia } from '../services/media-import.js';
import { getDb, saveAndClose } from '../services/video-db.js';
import { projectDir } from '../services/studio-store.js';

let app, dir;
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'video-studio-test-'));
  process.env.STUDIO_DIR = dir;
  process.env.DB_PATH = path.join(dir, 'videos.db');
  app = express(); app.use(express.json()); app.use('/api/projects', router);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
});
afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); delete process.env.STUDIO_DIR; delete process.env.DB_PATH; });

describe('studio projects', () => {
  it('recognizes M4A audio as audio rather than video', () => {
    expect(detectMedia(Buffer.from('00000014667479704d344120','hex'))).toEqual({mime:'audio/mp4',kind:'audio'});
  });
  it('duplicates versions and their independent composition and media snapshots', async () => {
    const project = (await request(app).post('/api/projects').send({name:'Original'})).body;
    const asset = (await request(app).post(`/api/projects/${project.id}/assets/upload?name=Logo`).set('Content-Type','application/octet-stream').send(png)).body;
    const videoId = '22222222-2222-4222-8222-222222222222';
    const version = (await request(app).post(`/api/projects/${project.id}/versions`).send({prompt:`Use @[Logo](${asset.id})`,assetIds:[asset.id],videoId})).body;
    const comp = path.join(projectDir(project.id),'versions',version.id,'composition');
    await fs.mkdir(comp,{recursive:true}); await fs.writeFile(path.join(comp,'index.html'),'<html>original</html>');
    const db = await getDb(); db.run("INSERT INTO videos (id,prompt,status,composition_path) VALUES (?,?,'composition_ready',?)",[videoId,version.prompt,comp]); await saveAndClose(db);
    const response = await request(app).post(`/api/projects/${project.id}/duplicate`).send({});
    expect(response.status).toBe(201);
    const cloned = (await request(app).get(`/api/projects/${response.body.id}`)).body;
    expect(cloned.versions[0].videoId).not.toBe(videoId);
    expect(cloned.brief).toBe(project.brief);
    await request(app).delete(`/api/projects/${project.id}`);
    expect(await fs.readFile(path.join(projectDir(cloned.id),'versions',cloned.versions[0].id,'composition','index.html'),'utf8')).toBe('<html>original</html>');
    const snapshot = await request(app).get(`/api/projects/${cloned.id}/versions/${cloned.versions[0].id}/assets/${asset.id}`);
    expect(snapshot.body).toEqual(png);
    await request(app).delete(`/api/projects/${cloned.id}`);
  });
  it('persists concurrent creations and project settings', async () => {
    const results = await Promise.all(Array.from({length: 8}, (_, i) => request(app).post('/api/projects').send({name:`Project ${i}`})));
    expect(results.every(r => r.status === 201)).toBe(true);
    const id = results[0].body.id;
    expect((await request(app).patch(`/api/projects/${id}`).send({brief:'draft', settings:{duration:15}})).status).toBe(200);
    const list = await request(app).get('/api/projects'); expect(list.body).toHaveLength(8);
    const project = await request(app).get(`/api/projects/${id}`); expect(project.body.brief).toBe('draft'); expect(project.body.settings.duration).toBe(15);
  });
  it('snapshots media independently of library deletion and validates parent project', async () => {
    const project = (await request(app).post('/api/projects').send({name:'Snapshot'})).body;
    const upload = await request(app).post(`/api/projects/${project.id}/assets/upload?name=Logo`).set('Content-Type','application/octet-stream').send(png);
    expect(upload.status).toBe(201); expect(upload.body.kind).toBe('image');
    const asset = upload.body;
    const version = await request(app).post(`/api/projects/${project.id}/versions`).send({prompt:'Use logo', assetIds:[asset.id]});
    expect(version.status).toBe(201);
    expect((await request(app).post(`/api/projects/${project.id}/versions`).send({prompt:'Bad', parentId:'not-real'})).status).toBe(404);
    expect((await request(app).delete(`/api/projects/${project.id}/assets/${asset.id}`)).status).toBe(200);
    const snapshot = await request(app).get(`/api/projects/${project.id}/versions/${version.body.id}/assets/${asset.id}`);
    expect(snapshot.status).toBe(200); expect(snapshot.body).toEqual(png);
  });
  it('rejects invalid media, private addresses, and malformed IDs', async () => {
    const p = (await request(app).post('/api/projects').send({name:'Media'})).body;
    expect((await request(app).post(`/api/projects/${p.id}/assets/upload`).set('Content-Type','application/octet-stream').send(Buffer.alloc(20))).status).toBe(400);
    expect((await request(app).post(`/api/projects/${p.id}/assets/import`).send({url:'http://127.0.0.1/secret'})).status).toBe(400);
    expect((await request(app).get('/api/projects/invalid')).status).toBe(404);
    expect(isPublicAddress('169.254.169.254')).toBe(false); expect(isPublicAddress('::ffff:127.0.0.1')).toBe(false);
    expect(isPublicAddress('8.8.8.8')).toBe(true);
  });
});
