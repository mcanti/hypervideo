import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { alignNarration } from './narration-alignment.js';

let server, dir, url;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alignment-test-'));
  server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body.transcript === 'fail') { res.writeHead(503); res.end(JSON.stringify({error:'model unavailable'})); return; }
    if (Buffer.from(body.audio, 'base64').toString() !== 'audio' || (body.language ?? 'ro') !== 'ro' || (body.transcript === 'auto' && 'language' in body)) { res.writeHead(400); res.end('{}'); return; }
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({words:[{text:body.transcript,start:0,end:0.5,confidence:0.9}]}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => { delete process.env.WHISPERX_URL; await new Promise(resolve => server.close(resolve)); await fs.rm(dir,{recursive:true,force:true}); });

describe('alignment worker transport', () => {
  it('sends audio and transcript and returns worker timestamps', async () => {
    process.env.WHISPERX_URL = url;
    const audioPath = path.join(dir,'audio.wav'); await fs.writeFile(audioPath,Buffer.from('audio'));
    expect(await alignNarration({audioPath,transcript:'Salut',language:'ro'})).toEqual([{text:'Salut',start:0,end:0.5,confidence:0.9}]);
  });
  it('leaves the language to the worker when none is given', async () => {
    const audioPath = path.join(dir,'audio.wav');
    expect((await alignNarration({audioPath,transcript:'auto'}))[0].text).toBe('auto');
    await expect(alignNarration({audioPath,transcript:'Salut',language:'../x'})).rejects.toThrow(/Invalid/);
  });
  it('reports failure rather than inventing word timings', async () => {
    const audioPath = path.join(dir,'audio.wav');
    await expect(alignNarration({audioPath,transcript:'fail',language:'ro'})).rejects.toThrow('model unavailable');
  });
});
