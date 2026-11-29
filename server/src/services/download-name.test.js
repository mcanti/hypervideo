import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { slug, videoFileName } from './download-name.js';
import { studioWrite } from './studio-store.js';

let dir, previous, render;
beforeAll(async () => {
  previous = process.env.STUDIO_DIR;
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'names-'));
  process.env.STUDIO_DIR = path.join(dir, 'studio');
  render = path.join(dir, 'render.mp4');
  await fs.writeFile(render, 'mp4');
  // Late in the evening in UTC is already the next day in Romania.
  const rendered = new Date('2026-03-14T23:30:00Z');
  await fs.utimes(render, rendered, rendered);
  await studioWrite(data => {
    data.projects.push({ id: 'p', name: 'Cursuri Română: Țară & Școală (copy)', updatedAt: '' }, { id: 'q', name: '🎬', updatedAt: '' });
    data.versions.push(
      { id: 'a', projectId: 'p', videoId: 'old', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'b', projectId: 'p', videoId: 'second', createdAt: '2026-01-02T00:00:00Z' },
      { id: 'c', projectId: 'p', videoId: 'numbered', createdAt: '2026-01-03T00:00:00Z', number: 13 },
      { id: 'd', projectId: 'q', videoId: 'emoji', createdAt: '2026-01-01T00:00:00Z', number: 1 },
    );
  });
});
afterAll(async () => {
  if (previous === undefined) delete process.env.STUDIO_DIR; else process.env.STUDIO_DIR = previous;
  await fs.rm(dir, { recursive: true, force: true });
});
const name = id => videoFileName({ id, render_path: render });

describe('download names', () => {
  it('turns project names into plain slugs', () => {
    expect(slug('  Cursuri Română: Țară & Școală (copy) ')).toBe('cursuri-romana-tara-scoala-copy');
    expect(slug(`${'a'.repeat(59)} b`)).toBe('a'.repeat(59));
    expect(slug('🎬')).toBe('');
  });
  it('contains the project, the version number and the render date', async () => {
    expect(await name('numbered')).toBe('cursuri-romana-tara-scoala-copy-v13-2026-03-15.mp4');
    expect(await name('second')).toBe('cursuri-romana-tara-scoala-copy-v2-2026-03-15.mp4');
    expect(await name('emoji')).toBe('proiect-v1-2026-03-15.mp4');
    expect(await name('12345678-aaaa')).toBe('www2video-12345678-2026-03-15.mp4');
  });
});
