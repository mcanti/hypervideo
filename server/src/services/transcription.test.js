import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { transcribe } from './transcription.js';

let server, file, previous, reply;
beforeAll(async () => {
  previous = process.env.WHISPERX_URL;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'speech-'));
  file = path.join(dir, 'a.mp3'); await fs.writeFile(file, 'audio');
  server = http.createServer((req, res) => { req.resume(); req.on('end', () => { if (!reply) return; res.statusCode = reply[0]; res.end(reply[1]); }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
});
afterAll(async () => {
  if (previous === undefined) delete process.env.WHISPERX_URL; else process.env.WHISPERX_URL = previous;
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  await fs.rm(path.dirname(file), { recursive: true, force: true });
});

describe('local transcription', () => {
  it('says what is wrong with the worker', async () => {
    delete process.env.WHISPERX_URL;
    await expect(transcribe(file)).rejects.toThrow(/nu este configurată/);
    process.env.WHISPERX_URL = `http://127.0.0.1:${server.address().port}`;
    reply = [404, '{}'];
    await expect(transcribe(file)).rejects.toThrow(/reconstruiește imaginea/);
    reply = [503, '{"error":"model"}'];
    await expect(transcribe(file)).rejects.toThrow(/model/);
    reply = [200, 'nu e json'];
    await expect(transcribe(file)).rejects.toThrow(/invalid/i);
    reply = null;
    await expect(transcribe(file, { timeoutMs: 100 })).rejects.toThrow(/nu răspunde/);
    process.env.WHISPERX_URL = 'http://127.0.0.1:1';
    await expect(transcribe(file)).rejects.toThrow(/nu răspunde/);
  });
});
