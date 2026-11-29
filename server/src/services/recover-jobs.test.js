import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getDb, saveAndClose } from './video-db.js';
import { recoverInterruptedJobs } from './recover-jobs.js';

it('marks interrupted generation failed and makes interrupted renders retryable', async () => {
  const dir=await mkdtemp(path.join(tmpdir(),'recover-')), previous=process.env.DB_PATH; process.env.DB_PATH=path.join(dir,'db');
  try {
    const db=await getDb();
    db.run("INSERT INTO videos (id,prompt,status) VALUES ('a','a','generating')");
    db.run("INSERT INTO videos (id,prompt,status,composition_path) VALUES ('b','b','rendering','/composition')");
    db.run("INSERT INTO videos (id,prompt,status) VALUES ('c','c','ready')");
    await saveAndClose(db); await recoverInterruptedJobs();
    const result=await getDb(); const rows=result.exec('SELECT id,status FROM videos ORDER BY id')[0].values; result.close();
    expect(rows).toEqual([['a','failed'],['b','composition_ready'],['c','ready']]);
  } finally { if(previous === undefined) delete process.env.DB_PATH; else process.env.DB_PATH=previous; await rm(dir,{recursive:true,force:true}); }
});
