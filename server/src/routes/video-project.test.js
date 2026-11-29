import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { composeFromPrompt } from '../services/composer.js';

vi.mock('../services/composer.js', () => ({
  composeFromPrompt: vi.fn(async (_prompt, options) => `<!DOCTYPE html><html><head></head><body><div id="root" data-composition-id="main" data-width="1280" data-height="720" data-duration="10"><img src="${options.projectAssets[0].path}"></div><script>window.__timelines={main:{}}</script></body></html>`),
  extractDesignTokens: vi.fn(), generateTTS: vi.fn(), generateSubtitles: vi.fn(),
}));
vi.mock('../services/composition-adjust.js', () => ({adjustComposition:vi.fn(async ({html,instruction}) => html.replace('</body>', `<p>${instruction}</p></body>`))}));
vi.mock('../services/hyperframes.js', async () => {
  const fs = await import('node:fs/promises'); const path = await import('node:path');
  class HyperFramesEngine {
    constructor(workDir) { this.workDir = workDir; }
    async init() { await fs.mkdir(this.workDir, {recursive:true}); }
    async writeComposition(html) { await fs.writeFile(path.join(this.workDir, 'index.html'), html); }
    async lint() { return {ok:true}; }
    async render() { await new Promise(resolve => setTimeout(resolve,100)); const outputPath=path.join(this.workDir,'render-source.mp4'); await fs.writeFile(outputPath,'mp4'); return {ok:true,outputPath}; }
  }
  return {HyperFramesEngine, createEngine: async dir => ({workDir:path.join(dir,'legacy'),engine:new HyperFramesEngine(path.join(dir,'legacy'))})};
});
let app, dir;
const png = Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(),'video-pipeline-'));
  process.env.DB_PATH = path.join(dir,'db.sqlite'); process.env.PROJECTS_DIR = path.join(dir,'legacy'); process.env.STUDIO_DIR = path.join(dir,'studio');
  const {default: video} = await import('./video.js'); const {default: projects} = await import('./projects.js');
  app = express(); app.use(express.json()); app.use('/api/video',video); app.use('/api/projects',projects);
  app.use((err,_req,res,_next) => res.status(err.status || 500).json({error:err.message}));
});
afterAll(async () => { await fs.rm(dir,{recursive:true,force:true}); });
async function waitReady(id) {
  for (let n=0; n<100; n++) {
    await new Promise(resolve => setTimeout(resolve,40));
    const result = await request(app).get(`/api/video/${id}/status`);
    if (result.body.status === 'composition_ready' || result.body.status === 'failed') return result.body;
  }
  throw new Error('Generation timed out');
}
describe('project generation and adjustments', () => {
  it('starts only one render when requests arrive together', async () => {
    const project = (await request(app).post('/api/projects').send({name:'Render'})).body;
    const asset = (await request(app).post(`/api/projects/${project.id}/assets/upload?name=Logo`).set('Content-Type','application/octet-stream').send(png)).body;
    const generated = await request(app).post('/api/video/generate').send({prompt:`Show @[Logo](${asset.id})`,options:{projectId:project.id,assetIds:[asset.id]}});
    expect((await waitReady(generated.body.videoId)).status).toBe('composition_ready');
    const results = await Promise.all([request(app).post(`/api/video/${generated.body.videoId}/render`), request(app).post(`/api/video/${generated.body.videoId}/render`)]);
    expect(results.map(result=>result.status).sort()).toEqual([202,400]);
    await vi.waitFor(async () => expect((await request(app).get(`/api/video/${generated.body.videoId}/status`)).body.status).toBe('ready'), {timeout:5000});
  },15000);
  it('holds generation slots until background compositions finish', async () => {
    const project = (await request(app).post('/api/projects').send({name:'Queue'})).body;
    const asset = (await request(app).post(`/api/projects/${project.id}/assets/upload?name=Logo`).set('Content-Type','application/octet-stream').send(png)).body;
    const original = vi.mocked(composeFromPrompt).getMockImplementation();
    const releases = []; let releaseRest = false;
    vi.mocked(composeFromPrompt).mockImplementation(async (...args) => {
      if (!releaseRest) await new Promise(resolve => releases.push(resolve));
      return original(...args);
    });
    const jobs = [];
    try {
      for (let i=0;i<4;i++) {
        const response = await request(app).post('/api/video/generate').send({prompt:`Show @[Logo](${asset.id})`,options:{projectId:project.id,assetIds:[asset.id]}});
        expect(response.status).toBe(202); jobs.push(response.body.videoId);
      }
      await vi.waitFor(() => expect(releases).toHaveLength(3), {timeout:5000});
      expect((await request(app).get(`/api/video/${jobs[3]}/status`)).body.progress.step).toBe('queued');
      releases[0]();
      await vi.waitFor(() => expect(releases).toHaveLength(4), {timeout:5000});
    } finally {
      releaseRest = true;
      for (const release of releases) release();
      for (const id of jobs) await waitReady(id);
      vi.mocked(composeFromPrompt).mockImplementation(original);
    }
  },15000);
  it('snapshots asset media and adjusts a child without changing its parent', async () => {
    const project = (await request(app).post('/api/projects').send({name:'Example'})).body;
    const asset = (await request(app).post(`/api/projects/${project.id}/assets/upload?name=Logo`).set('Content-Type','application/octet-stream').send(png)).body;
    const generated = await request(app).post('/api/video/generate').send({prompt:`Show @[Logo](${asset.id})`,options:{projectId:project.id,assetIds:[asset.id]}});
    expect(generated.status).toBe(202); expect(generated.body.versionId).toBeTruthy();
    expect((await waitReady(generated.body.videoId)).status).toBe('composition_ready');
    const url = `/api/video/${generated.body.videoId}/media/${asset.id}.png`;
    expect((await request(app).get(url)).body).toEqual(png);
    const before = (await request(app).get(`/api/video/${generated.body.videoId}/composition`)).text;
    expect(before).toContain(`media/${asset.id}.png`);
    await request(app).delete(`/api/projects/${project.id}/assets/${asset.id}`);
    const child = await request(app).post(`/api/video/${generated.body.videoId}/adjust`).send({projectId:project.id,parentVersionId:generated.body.versionId,instruction:'Use a blue title'});
    expect(child.status).toBe(202);
    expect((await waitReady(child.body.videoId)).status).toBe('composition_ready');
    const childHtml = (await request(app).get(`/api/video/${child.body.videoId}/composition`)).text;
    expect(childHtml).toContain('Use a blue title');
    expect((await request(app).get(`/api/video/${generated.body.videoId}/composition`)).text).toBe(before);
    expect((await request(app).get(`/api/video/${child.body.videoId}/media/${asset.id}.png`)).body).toEqual(png);
    const versions = (await request(app).get(`/api/projects/${project.id}/versions`)).body;
    expect(versions.find(v => v.id === child.body.versionId).parentId).toBe(generated.body.versionId);
  },15000);
  it('rejects mentions not in the project snapshot', async () => {
    const project = (await request(app).post('/api/projects').send({name:'Example'})).body;
    const response = await request(app).post('/api/video/generate').send({prompt:'Use @[missing](d3b07384-d9a2-4d8e-bb21-123456789abc)',options:{projectId:project.id,assetIds:[]}});
    expect(response.status).toBe(400);
  });
});
