import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const generate = vi.fn();
vi.mock('@google/generative-ai', () => ({ GoogleGenerativeAI: class { getGenerativeModel() { return { generateContent: generate }; } } }));
vi.mock('./stock-library.js', () => ({ searchStock: vi.fn() }));
vi.mock('./project-assets.js', () => ({ importStockAsset: vi.fn(async (_project, item) => ({ asset: { id: `asset-${item.id}`, name: `Clip ${item.id}`, kind: item.type, stock: { id: item.id } } })) }));

vi.mock('./composition-adjust.js', () => ({ adjustComposition: vi.fn(async ({ html }) => html.replace('</body>', '<img src="media/b.mp4"></body>')) }));
const { planSurprise, gatherStock, surpriseBrief, useMaterials } = await import('./creative.js');
const { adjustComposition } = await import('./composition-adjust.js');
const { searchStock } = await import('./stock-library.js');
const answer = value => ({ response: { text: () => typeof value === 'string' ? value : JSON.stringify(value) } });
const candidates = ['1', '2'].map(id => ({ id, type: 'video', thumbnail: `https://images.pexels.com/videos/${id}.jpg` }));
const request = { type: 'video', query: 'office', purpose: 'scena 1' };

beforeEach(() => { vi.stubEnv('GEMINI_API_KEY', 'test'); generate.mockReset(); vi.mocked(searchStock).mockResolvedValue({ items: candidates });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }))); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('creative director', () => {
  it('limits stock requests and drops narration when the video has none', async () => {
    generate.mockResolvedValue(answer({ concept: 'C', brief: 'B', narration: 'nu', stock: [request, request, { type: 'audio', query: 'x' }, request, request] }));
    const plan = await planSurprise({ brief: 'b', scenes: [], assets: [], duration: 10, width: 1, height: 1, narration: false, stockAvailable: true });
    expect(plan.stock).toHaveLength(3);
    expect(plan.narration).toBe('');
  });
  it('rejects an unusable proposal', async () => {
    generate.mockResolvedValue(answer({ concept: '' }));
    await expect(planSurprise({ brief: 'b', scenes: [], assets: [], duration: 10 })).rejects.toThrow(/variantă/);
  });
  it('downloads the candidate the model picked after seeing the pictures', async () => {
    generate.mockResolvedValue(answer({ picks: [{ request: 0, id: '2' }] }));
    const added = await gatherStock('p', [request], { concept: 'c', orientation: 'portrait' });
    expect(added.map(item => item.asset.id)).toEqual(['asset-2']);
    expect(generate.mock.calls[0][0].filter(part => part.inlineData)).toHaveLength(2);
  });
  it('downloads nothing when no picture fits, and the first result when judging fails', async () => {
    generate.mockResolvedValueOnce(answer({ picks: [] }));
    expect(await gatherStock('p', [request], { concept: 'c' })).toEqual([]);
    generate.mockRejectedValueOnce(new Error('limit'));
    expect((await gatherStock('p', [request], { concept: 'c' }))[0].asset.id).toBe('asset-1');
  });
  it('downloads a series when several are asked for, completing it from the search', async () => {
    vi.mocked(searchStock).mockResolvedValue({ items: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].map(id => ({ id, type: 'video', thumbnail: `https://images.pexels.com/videos/${id}.jpg` })) });
    generate.mockResolvedValueOnce(answer({ picks: [{ request: 0, id: '3' }, { request: 0, id: '8' }, { request: 0, id: '3' }, { request: 0, id: '9' }] }));
    expect((await gatherStock('p', [{ ...request, count: 4 }], { concept: 'c' })).map(item => item.asset.id)).toEqual(['asset-3', 'asset-8', 'asset-1', 'asset-2']);
    expect(generate.mock.calls[0][0].some(part => part.text?.includes('(4 needed)'))).toBe(true);
    generate.mockRejectedValueOnce(new Error('limit'));
    expect(await gatherStock('p', [{ ...request, count: 8 }], { concept: 'c' })).toHaveLength(8);
  });
  it('removes invented references and lists the new media', () => {
    const brief = surpriseBrief('Cu @[logo](aaaa) și @[inventat](bbbb)', [{ id: 'aaaa' }], [{ asset: { id: 'cccc', name: 'Clip', kind: 'video' }, purpose: 'intro' }]);
    expect(brief).toContain('@[logo](aaaa) și inventat');
    expect(brief).toContain('- @[Clip](cccc) (video): intro');
  });
  it('asks again only for materials the composition left out', async () => {
    const fs = await import('node:fs/promises'), os = await import('node:os'), path = await import('node:path');
    const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'use-')), 'index.html');
    await fs.writeFile(file, '<body><img src="media/a.jpg"></body>');
    const a = { name: 'A', path: 'media/a.jpg' }, b = { name: 'B', path: 'media/b.mp4' };
    expect(await useMaterials({ file, prompt: 'p', assets: [a, b], required: [a] })).toEqual([]);
    expect(adjustComposition).not.toHaveBeenCalled();
    expect(await useMaterials({ file, prompt: 'p', assets: [a, b], required: [a, b] })).toEqual([]);
    expect(adjustComposition.mock.calls[0][0].instruction).toContain('B (media/b.mp4)');
    expect(adjustComposition.mock.calls[0][0].instruction).not.toContain('media/a.jpg');
    expect(await fs.readFile(file, 'utf8')).toContain('media/b.mp4');
  });
});
