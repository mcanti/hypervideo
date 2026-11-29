import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

let server, dir, base, db;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'events-'));
  process.env.DB_PATH = path.join(dir, 'db.sqlite'); process.env.STUDIO_DIR = path.join(dir, 'studio');
  db = await import('../services/video-db.js');
  const connection = await db.getDb();
  connection.run("INSERT INTO videos (id,prompt,status) VALUES ('v1','Brief','generating')");
  await db.saveAndClose(connection);
  const { default: router } = await import('./video.js');
  const app = express(); app.use('/api/video', router);
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api/video`;
});
afterAll(async () => { server.closeAllConnections(); server.close(); await fs.rm(dir, { recursive: true, force: true }); });

/** Collect stream blocks until the expected number has arrived. */
function listen(id, count, onFirst) {
  return new Promise((resolve, reject) => {
    const request = http.get(`${base}/${id}/events`, response => {
      let buffer = ''; const blocks = [];
      response.on('data', chunk => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          blocks.push(buffer.slice(0, end)); buffer = buffer.slice(end + 2);
          if (blocks.length === 1) onFirst?.();
          if (blocks.length === count) { request.destroy(); resolve({ response, blocks }); }
        }
      });
    });
    request.on('error', reject);
  });
}

describe('video events', () => {
  it('sends the current status and pushes each change', async () => {
    const { response, blocks } = await listen('v1', 2, async () => {
      const connection = await db.getDb();
      connection.run("UPDATE videos SET status = 'composition_ready' WHERE id = 'v1'");
      await db.saveAndClose(connection);
    });
    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(blocks.map(block => JSON.parse(block.replace(/^data: /, '')).status)).toEqual(['generating', 'composition_ready']);
  });
  it('tells the client when the video does not exist', async () => {
    const { blocks } = await listen('missing', 1);
    expect(blocks[0]).toContain('event: gone');
  });
});
