import { describe,it,expect,beforeEach,afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import router from './projects.js';
import { getDb,saveAndClose } from '../services/video-db.js';
import { projectDir } from '../services/studio-store.js';

let app,dir;
const png=Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
const mime='application/vnd.www2video.project+json';
beforeEach(async()=>{
  dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-transfer-')); process.env.STUDIO_DIR=path.join(dir,'studio'); process.env.DB_PATH=path.join(dir,'db.sqlite');
  app=express(); app.use(express.json()); app.use('/api/projects',router); app.use((err,_req,res,_next)=>res.status(err.status||500).json({error:err.message}));
});
afterEach(async()=>{await fs.rm(dir,{recursive:true,force:true});delete process.env.STUDIO_DIR;delete process.env.DB_PATH;});
async function video(id,composition,render=null) {
  const db=await getDb(); db.run("INSERT INTO videos (id,prompt,status,composition_path,render_path,tts_text) VALUES (?,?,'composition_ready',?,?,?)",[id,'Salut',composition,render,'Salut']); await saveAndClose(db);
}

describe('project transfer',()=>{
  it('round trips an independent project preserving prompts and artifacts',async()=>{
    const project=(await request(app).post('/api/projects').send({name:'Test'})).body;
    const asset=(await request(app).post(`/api/projects/${project.id}/assets/upload?name=Logo`).set('Content-Type','application/octet-stream').send(png)).body;
    const prompt=`Folosește @[Logo](${asset.id})`, id='11111111-1111-4111-8111-111111111111';
    const version=(await request(app).post(`/api/projects/${project.id}/versions`).send({prompt,assetIds:[asset.id],videoId:id})).body;
    const comp=path.join(projectDir(project.id),'versions',version.id,'composition'); await fs.mkdir(comp,{recursive:true}); await fs.writeFile(path.join(comp,'index.html'),'<html>Test</html>');
    const render=path.join(dir,'render.mp4'); await fs.writeFile(render,'render'); await video(id,comp,render);
    const exported=await request(app).get(`/api/projects/${project.id}/export`); expect(exported.status).toBe(200);
    const encoded=Buffer.isBuffer(exported.body) ? exported.body : Buffer.from(exported.text);
    const imported=await request(app).post('/api/projects/import').set('Content-Type',mime).send(encoded.toString('utf8'));
    expect(imported.status, JSON.stringify(imported.body)).toBe(201);
    await request(app).delete(`/api/projects/${project.id}`);
    const restored=(await request(app).get(`/api/projects/${imported.body.id}`)).body;
    expect(restored.versions[0].prompt).toBe(prompt); expect(restored.versions[0].videoId).not.toBe(id);
    expect(await fs.readFile(path.join(projectDir(restored.id),'versions',restored.versions[0].id,'composition','index.html'),'utf8')).toBe('<html>Test</html>');
    expect(await fs.readFile(path.join(projectDir(restored.id),'versions',restored.versions[0].id,'render.mp4'),'utf8')).toBe('render');
    expect((await request(app).get(`/api/projects/${restored.id}/versions/${restored.versions[0].id}/assets/${asset.id}`)).body).toEqual(png);
  });
  it('rejects traversal and non-media assets',async()=>{
    const empty={format:'www2video-project',version:1,project:{name:'X'},assets:[],versions:[],videos:{},files:{'assets/../../escape':'aA=='}};
    const result=await request(app).post('/api/projects/import').set('Content-Type',mime).send(JSON.stringify(empty));
    expect(result.status).toBe(400); expect(await fs.stat(path.join(dir,'escape')).then(()=>true,()=>false)).toBe(false);
  });
  it('migrates legacy artifacts without moving originals and is idempotent',async()=>{
    const legacy=path.join(dir,'legacy'); await fs.mkdir(legacy); await fs.writeFile(path.join(legacy,'index.html'),'<html>legacy</html>');
    const id='33333333-3333-4333-8333-333333333333'; await video(id,legacy);
    const first=await request(app).post('/api/projects/import-legacy'); expect(first.status).toBe(200); expect(first.body.imported).toBe(1);
    const project=(await request(app).get(`/api/projects/${first.body.projectId}`)).body; expect(project.versions[0].videoId).not.toBe(id);
    expect(await fs.readFile(path.join(legacy,'index.html'),'utf8')).toBe('<html>legacy</html>');
    const second=await request(app).post('/api/projects/import-legacy'); expect(second.body.imported).toBe(0);
  });
});
