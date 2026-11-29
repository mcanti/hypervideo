import { describe,it,expect,beforeEach,afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import router from './projects.js';
import { getDb,saveAndClose } from '../services/video-db.js';
import { projectDir, studioWrite } from '../services/studio-store.js';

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

const binary=(response,done)=>{ const chunks=[]; response.on('data',chunk=>chunks.push(chunk)); response.on('end',()=>done(null,Buffer.concat(chunks))); };
async function download(id) { const response=await request(app).get(`/api/projects/${id}/export`).buffer(true).parse(binary); expect(response.status).toBe(200); return response.body; }
const upload=body=>request(app).post('/api/projects/import').set('Content-Type',mime).serialize(value=>value).send(body);
function read(archive) { const length=Number(archive.readBigUInt64BE(11)); return {manifest:JSON.parse(archive.subarray(19,19+length).toString('utf8'))}; }

describe('project transfer',()=>{
  it('round trips an independent project preserving prompts and artifacts',async()=>{
    const project=(await request(app).post('/api/projects').send({name:'Test'})).body;
    const asset=(await request(app).post(`/api/projects/${project.id}/assets/upload?name=Logo`).set('Content-Type','application/octet-stream').send(png)).body;
    const prompt=`Folosește @[Logo](${asset.id})`, id='11111111-1111-4111-8111-111111111111';
    const version=(await request(app).post(`/api/projects/${project.id}/versions`).send({prompt,assetIds:[asset.id],videoId:id})).body;
    const comp=path.join(projectDir(project.id),'versions',version.id,'composition'); await fs.mkdir(comp,{recursive:true}); await fs.writeFile(path.join(comp,'index.html'),'<html>Test</html>');
    const render=path.join(dir,'render.mp4'); await fs.writeFile(render,'render'); await video(id,comp,render);
    // A second copy of the same material must not make the archive bigger.
    await fs.mkdir(path.join(comp,'media'),{recursive:true}); await fs.writeFile(path.join(comp,'media','copy.png'),png);
    const encoded=await download(project.id);
    const {manifest}=read(encoded);
    expect(manifest.blobs.filter(blob=>blob.size===png.length)).toHaveLength(1);
    expect(Object.keys(manifest.files).filter(name=>manifest.files[name]===manifest.files[`assets/${asset.id}`])).toHaveLength(3);
    const imported=await upload(encoded);
    expect(imported.status, JSON.stringify(imported.body)).toBe(201);
    await request(app).delete(`/api/projects/${project.id}`);
    const restored=(await request(app).get(`/api/projects/${imported.body.id}`)).body;
    expect(restored.versions[0].prompt).toBe(prompt); expect(restored.versions[0].videoId).not.toBe(id);
    expect(await fs.readFile(path.join(projectDir(restored.id),'versions',restored.versions[0].id,'composition','index.html'),'utf8')).toBe('<html>Test</html>');
    // The MP4 is not carried: the imported version is ready to be rendered again.
    await expect(fs.access(path.join(projectDir(restored.id),'versions',restored.versions[0].id,'render.mp4'))).rejects.toThrow();
    expect((await request(app).get(`/api/projects/${restored.id}/versions/${restored.versions[0].id}/assets/${asset.id}`)).body).toEqual(png);
    expect(await fs.readFile(path.join(projectDir(restored.id),'versions',restored.versions[0].id,'composition','media','copy.png'))).toEqual(png);
    expect((await fs.readdir(path.join(dir,'studio'))).filter(name=>name.endsWith('.tmp'))).toEqual([]);
  });
  it('rejects truncated or altered archives without leaving anything behind',async()=>{
    const project=(await request(app).post('/api/projects').send({name:'Stricat'})).body;
    await request(app).post(`/api/projects/${project.id}/assets/upload?name=Logo`).set('Content-Type','application/octet-stream').send(png);
    const good=await download(project.id);
    const altered=Buffer.from(good); altered[altered.length-1]^=1;
    for (const bad of [good.subarray(0,good.length-3),altered,Buffer.concat([good,Buffer.from('x')])]) expect((await upload(bad)).status).toBe(400);
    expect((await request(app).get('/api/projects')).body).toHaveLength(1);
    expect((await fs.readdir(path.join(dir,'studio'))).filter(name=>name.startsWith('.'))).toEqual([]);
  });
  it('keeps the order, dates and numbers of versions',async()=>{
    const project=(await request(app).post('/api/projects').send({name:'Ordine'})).body;
    const create=prompt=>request(app).post(`/api/projects/${project.id}/versions`).send({prompt}).then(r=>r.body);
    const first=await create('prima'); await new Promise(resolve=>setTimeout(resolve,15)); const second=await create('a doua');
    const imported=await upload(await download(project.id)); expect(imported.status).toBe(201);
    const versions=(await request(app).get(`/api/projects/${imported.body.id}/versions`)).body;
    expect(versions.map(v=>[v.prompt,v.createdAt])).toEqual([['a doua',second.createdAt],['prima',first.createdAt]]);
  });
  it('leaves out rendered video and generated voice but keeps materials and original recordings',async()=>{
    const project=(await request(app).post('/api/projects').send({name:'Audio'})).body;
    const sound=Buffer.concat([Buffer.from('ID3'),Buffer.alloc(64,7)]);
    const asset=(await request(app).post(`/api/projects/${project.id}/assets/upload?name=Muzica`).set('Content-Type','application/octet-stream').send(sound)).body;
    const make=async(id,scripted)=>{
      const version=(await request(app).post(`/api/projects/${project.id}/versions`).send({prompt:'p',assetIds:[asset.id],videoId:id})).body;
      const comp=path.join(projectDir(project.id),'versions',version.id,'composition'); await fs.mkdir(path.join(comp,'audio','segments'),{recursive:true}); await fs.mkdir(path.join(comp,'media'));
      await fs.writeFile(path.join(comp,'index.html'),'<html></html>'); await fs.writeFile(path.join(comp,'media','m.mp3'),sound);
      await fs.writeFile(path.join(comp,'audio','narration.wav'),`voce ${id}`); await fs.writeFile(path.join(comp,'audio','segments','s.wav'),`replica ${id}`);
      if (scripted) await fs.writeFile(path.join(comp,'narration-script.json'),'{"segments":[]}');
      const render=path.join(path.dirname(comp),'render.mp4'); await fs.writeFile(render,`mp4 ${id}`);
      const db=await getDb(); db.run("INSERT INTO videos (id,prompt,status,composition_path,render_path,tts_path) VALUES (?,'p','ready',?,?,?)",[id,comp,render,path.join(comp,'audio','narration.wav')]); await saveAndClose(db);
      return version;
    };
    await make('44444444-4444-4444-8444-444444444444',true); await make('55555555-5555-4555-8555-555555555555',false);
    const archive=await download(project.id), {manifest}=read(archive), names=Object.keys(manifest.files);
    expect(names.filter(name=>name.endsWith('render.mp4'))).toEqual([]);
    expect(names.filter(name=>name.endsWith('narration.wav'))).toHaveLength(1);
    expect(names.filter(name=>name.includes('/segments/'))).toHaveLength(1);
    expect(names.filter(name=>name.endsWith('media/m.mp3') || name.includes(asset.id))).toHaveLength(5);
    expect(Object.values(manifest.videos).map(video=>[video.status,!!video.tts,!!video.render]).sort()).toEqual([['composition_ready',false,false],['composition_ready',true,false]]);
    expect((await upload(archive)).status).toBe(201);
  });
  it('keeps where a cut moment came from, and only trusted source addresses',async()=>{
    const project=(await request(app).post('/api/projects').send({name:'Sursa'})).body;
    for (const name of ['bun','rau']) await request(app).post(`/api/projects/${project.id}/assets/upload?name=${name}`).set('Content-Type','application/octet-stream').send(png);
    await studioWrite(data=>{ for (const asset of data.assets.filter(item=>item.projectId===project.id)) asset.source={url:asset.name==='bun'?'https://www.youtube.com/watch?v=PmkWP0muTqI':'javascript:alert(1)',title:'T',author:'A',start:3,end:9,idea:'i',extra:'x'}; });
    const imported=(await upload(await download(project.id))).body;
    const sources=Object.fromEntries((await request(app).get(`/api/projects/${imported.id}`)).body.assets.map(asset=>[asset.name,asset.source]));
    expect(sources.bun).toEqual({url:'https://www.youtube.com/watch?v=PmkWP0muTqI',title:'T',author:'A',start:3,end:9,idea:'i'});
    expect(sources.rau.url).toBeNull();
  });
  it('still imports a version 1 archive',async()=>{
    const id='22222222-2222-4222-8222-222222222222';
    const old={format:'www2video-project',version:1,project:{name:'Vechi'},assets:[{id,name:'a.png',kind:'image',mime:'image/png'}],versions:[],videos:{},files:{[`assets/${id}`]:png.toString('base64')}};
    const imported=await upload(Buffer.from(JSON.stringify(old)));
    expect(imported.status, JSON.stringify(imported.body)).toBe(201);
    expect((await request(app).get(`/api/projects/${imported.body.id}/assets/${id}/file`)).body).toEqual(png);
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
