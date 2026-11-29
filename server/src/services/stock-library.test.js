import { describe, it, expect, vi, afterEach } from 'vitest';
import { searchStock, getStockItem, stockAssetName, stockCredit } from './stock-library.js';

const reply = (body, status = 200) => vi.fn(async () => ({ ok: status < 400, status, json: async () => body }));
const video = { id: 7, url: 'https://www.pexels.com/video/x-7/', image: 'thumb', duration: 9, user: { name: 'Ana', url: 'https://www.pexels.com/@ana' },
  video_files: [2160, 360, 1080].map(width => ({ file_type: 'video/mp4', width, height: Math.round(width * 16 / 9), link: `https://videos.pexels.com/${width}.mp4` })) };

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('stock library', () => {
  it('picks the Full HD file and keeps the key in a header', async () => {
    vi.stubEnv('PEXELS_API_KEY', 'secret');
    const fetcher = reply({ videos: [video], next_page: 'more' });
    vi.stubGlobal('fetch', fetcher);
    const result = await searchStock({ type: 'video', query: ' birou ', orientation: 'portrait' });
    expect(result).toMatchObject({ hasMore: true, items: [{ id: '7', author: 'Ana', download: 'https://videos.pexels.com/1080.mp4', preview: 'https://videos.pexels.com/360.mp4' }] });
    const [url, options] = fetcher.mock.calls[0];
    expect(url).toContain('query=birou');
    expect(url).not.toContain('secret');
    expect(options.headers.Authorization).toBe('secret');
  });
  it('asks Openverse for commercially usable audio without a key', async () => {
    const fetcher = reply({ page_count: 1, results: [{ id: 'a', url: 'https://x/a.mp3', license: 'by', license_version: '3.0', title: 'Pian', creator: 'Ion', duration: 61000 }, { id: 'b', url: 'https://x/b.mp3', license: 'by-nc' }] });
    vi.stubGlobal('fetch', fetcher);
    const result = await searchStock({ type: 'audio', query: 'piano', audio: 'music' });
    expect(result.items).toEqual([expect.objectContaining({ license: 'CC BY 3.0', duration: 61, author: 'Ion' })]);
    expect(fetcher.mock.calls[0][0]).toMatch(/license=cc0%2Cby&source=jamendo/);
  });
  it('explains a missing key and a reached limit', async () => {
    vi.stubEnv('PEXELS_API_KEY', '');
    await expect(searchStock({ type: 'image', query: 'x' })).rejects.toMatchObject({ status: 503, message: expect.stringContaining('PEXELS_API_KEY') });
    vi.stubGlobal('fetch', reply({}, 429));
    await expect(searchStock({ type: 'audio', query: 'x' })).rejects.toMatchObject({ status: 429 });
  });
  it('rejects identifiers that could change the requested path', async () => {
    for (const id of ['../1', '1?x=2', 7]) await expect(getStockItem('video', id)).rejects.toMatchObject({ status: 400 });
  });
  it('builds mention-safe names and drops unsafe credit links', () => {
    expect(stockAssetName({ type: 'audio', title: 'Mix [live] (1)', author: 'A/B' }, '', '.mp3')).toBe('Mix  live   1  - A B.mp3');
    expect(stockCredit({ id: '1', type: 'image', provider: 'Pexels', pageUrl: 'javascript:alert(1)' }).pageUrl).toBeNull();
    expect(stockCredit({ id: '1', type: 'image', provider: 'Alt' })).toBeNull();
  });
});
