import { describe, it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { getDb, saveAndClose } from './video-db.js';

describe('video database serialization', () => {
  it('does not delete a version being committed by another process during cleanup', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(),'studio-cleanup-race-'));
    const previous = process.env.DB_PATH;
    const env = {...process.env, DB_PATH:path.join(dir,'db.sqlite'), STUDIO_DIR:path.join(dir,'studio'), RENDERS_DIR:path.join(dir,'renders')};
    process.env.DB_PATH = env.DB_PATH;
    const videoModule = pathToFileURL(path.resolve('src/services/video-db.js')).href;
    const studioModule = pathToFileURL(path.resolve('src/services/studio-store.js')).href;
    const code = `import {getDb,saveAndClose} from ${JSON.stringify(videoModule)}; import {studioWrite} from ${JSON.stringify(studioModule)}; await studioWrite(async data=>{const db=await getDb();db.run("INSERT INTO videos (id,prompt,status,created_at) VALUES ('kept','test','failed','2000-01-01')");await saveAndClose(db);console.log('ready');await new Promise(r=>setTimeout(r,500));data.versions.push({videoId:'kept'});});`;
    const writer = spawn(process.execPath, ['--input-type=module','-e',code], {env,stdio:['ignore','pipe','pipe']});
    const finished = new Promise((resolve,reject)=>{ writer.on('error',reject); writer.on('exit',code=>code===0?resolve():reject(new Error(`writer exited ${code}`))); });
    try {
      await new Promise((resolve,reject)=>{ writer.stdout.once('data',resolve); writer.once('error',reject); });
      await Promise.all([finished,promisify(execFile)(process.execPath,[path.resolve('../scripts/cleanup.js')],{env,timeout:30000})]);
      const db = await getDb(); const count = db.exec("SELECT count(*) FROM videos WHERE id='kept'")[0].values[0][0]; db.close();
      expect(count).toBe(1);
    } finally { writer.kill(); if (previous === undefined) delete process.env.DB_PATH; else process.env.DB_PATH = previous; await rm(dir,{recursive:true,force:true}); }
  },30000);
  it('serializes updates across independent server and maintenance processes', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(),'video-db-process-'));
    const previous = process.env.DB_PATH;
    process.env.DB_PATH = path.join(dir,'db.sqlite');
    const moduleUrl = pathToFileURL(path.resolve('src/services/video-db.js')).href;
    const code = `import {getDb,saveAndClose} from ${JSON.stringify(moduleUrl)}; for(let i=0;i<5;i++){const db=await getDb();db.run('INSERT INTO videos (id,prompt) VALUES (?,?)',[process.argv[1]+i,'test']);await new Promise(r=>setTimeout(r,10));await saveAndClose(db);}`;
    const run = promisify(execFile);
    try {
      await Promise.all(['first','second'].map(prefix => run(process.execPath, ['--input-type=module','-e',code,prefix], {env:{...process.env},timeout:30000})));
      const db = await getDb(); const count = db.exec('SELECT count(*) FROM videos')[0].values[0][0]; db.close();
      expect(count).toBe(10);
      const cleanup = path.resolve('../scripts/cleanup.js');
      await Promise.all([
        run(process.execPath, [cleanup], {env:{...process.env,STUDIO_DIR:path.join(dir,'studio'),RENDERS_DIR:path.join(dir,'renders')},timeout:30000}),
        run(process.execPath, ['--input-type=module','-e',code,'third'], {env:{...process.env},timeout:30000}),
      ]);
      const after = await getDb(); const countAfter = after.exec('SELECT count(*) FROM videos')[0].values[0][0]; after.close();
      expect(countAfter).toBe(15);
    } finally { if (previous === undefined) delete process.env.DB_PATH; else process.env.DB_PATH = previous; await rm(dir,{recursive:true,force:true}); }
  },30000);
  it('preserves simultaneous read-modify-write operations and releases failed leases', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(),'video-db-'));
    const previous = process.env.DB_PATH;
    process.env.DB_PATH = path.join(dir,'db.sqlite');
    try {
      await Promise.all(Array.from({length:20}, async (_, index) => {
        const db = await getDb();
        db.run('INSERT INTO videos (id,prompt) VALUES (?,?)',[String(index),'test']);
        await saveAndClose(db);
      }));
      const db = await getDb();
      const count = db.exec('SELECT count(*) FROM videos')[0].values[0][0];
      db.close();
      expect(count).toBe(20);
      const broken = await getDb();
      expect(() => broken.run('INVALID SQL')).toThrow();
      const usable = await getDb();
      expect(usable.exec('SELECT count(*) FROM videos')[0].values[0][0]).toBe(20);
      usable.close();
    } finally { if (previous === undefined) delete process.env.DB_PATH; else process.env.DB_PATH = previous; await rm(dir,{recursive:true,force:true}); }
  });
});
