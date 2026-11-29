import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(3000)]);
vi.mock('./media-import.js', async original => ({ ...await original(), downloadMedia: vi.fn(async url => url.includes('broken') ? Promise.reject(new Error('404')) : url.includes('tiny') ? png.subarray(0, 40) : png) }));
const { findSiteImages, saveSiteMaterials } = await import('./site-materials.js');
const { studioWrite, studioRead } = await import('./studio-store.js');
const { downloadMedia } = await import('./media-import.js');

const html = `<head><link rel="icon" href="/f.ico" sizes="48x48"><link rel="apple-touch-icon" href="/touch.png"><meta property="og:image" content="https://cdn.test/cover.png"></head>
<body><img class="flag" src="/flags/ro.svg" width="26" height="26"><img src="/shots/lesson.webp" width="1600" alt="Lecția [1]"><img src="data:image/png;base64,AA"><img src="/brand/logo.png" width="40"><img src="/broken.png"><img src="/tiny.png"></body>`;
let dir, previous;
beforeAll(async () => { previous = process.env.STUDIO_DIR; dir = await fs.mkdtemp(path.join(os.tmpdir(), 'site-')); process.env.STUDIO_DIR = dir; await studioWrite(data => { data.projects.push({ id: 'p', name: 'P', updatedAt: '' }); }); });
afterAll(async () => { if (previous === undefined) delete process.env.STUDIO_DIR; else process.env.STUDIO_DIR = previous; await fs.rm(dir, { recursive: true, force: true }); });

describe('website materials', () => {
  it('ranks logo, cover and icons before content and skips declared small images', () => {
    expect(findSiteImages(html, 'https://site.test/ro/').map(item => item.url)).toEqual(['https://site.test/brand/logo.png', 'https://cdn.test/cover.png', 'https://site.test/touch.png', 'https://site.test/shots/lesson.webp', 'https://site.test/broken.png', 'https://site.test/tiny.png']);
  });
  it('saves usable images once, with mention-safe names', async () => {
    const first = await saveSiteMaterials('p', html, 'https://site.test/');
    expect(first.map(asset => asset.name)).toEqual(['logo - site.test.png', 'Imagine de prezentare - site.test.png', 'Pictograma aplicației - site.test.png', 'Lecția 1 - site.test.png']);
    expect(first[0]).toMatchObject({ kind: 'image', site: { host: 'site.test' }, sourceUrl: 'https://site.test/brand/logo.png' });
    vi.mocked(downloadMedia).mockClear();
    expect((await saveSiteMaterials('p', html, 'https://site.test/')).map(asset => asset.id)).toEqual(first.map(asset => asset.id));
    expect(vi.mocked(downloadMedia).mock.calls.map(([url]) => url)).toEqual(['https://site.test/broken.png', 'https://site.test/tiny.png']);
    expect(await studioRead(data => data.assets.length)).toBe(4);
  });
});
