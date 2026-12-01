import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const generate = vi.fn();
vi.mock('@google/generative-ai', () => ({ GoogleGenerativeAI: class { getGenerativeModel() { return { generateContent: generate }; } } }));
const gather = vi.fn();
vi.mock('./creative.js', () => ({ gatherStock: (...args) => gather(...args) }));
const { matchPattern, planMaterials, materialsForBrief } = await import('./brief-materials.js');
const { studioWrite } = await import('./studio-store.js');

const answer = value => ({ response: { text: () => JSON.stringify(value) } });
const asset = (id, name, kind = 'image', more = {}) => ({ id, projectId: 'p', name, kind, ...more });
const library = [asset('a1', 'secretary phone desk - Pexels 1.jpg'), asset('a2', 'Secretary phone desk - Pexels 2.jpg'), asset('a10', 'secretary phone desk - Pexels 10.jpg'),
  asset('b1', 'secretary phone walk.mp4', 'video'), asset('c1', 'Siglă ȘCOALĂ.png', 'image', { site: { host: 'lumi.bot' } }), asset('d1', 'secretary phone talk', 'youtube', { youtube: {} })];
let dir, previous;
beforeAll(async () => {
  previous = process.env.STUDIO_DIR; dir = await fs.mkdtemp(path.join(os.tmpdir(), 'materials-')); process.env.STUDIO_DIR = dir; process.env.GEMINI_API_KEY = 'test';
  await studioWrite(data => { data.projects.push({ id: 'p', name: 'P' }, { id: 'empty', name: 'E' }); data.assets.push(...library); });
});
afterAll(async () => { delete process.env.GEMINI_API_KEY; delete process.env.PEXELS_API_KEY; if (previous === undefined) delete process.env.STUDIO_DIR; else process.env.STUDIO_DIR = previous; await fs.rm(dir, { recursive: true, force: true }); });
beforeEach(() => { generate.mockReset(); gather.mockReset().mockResolvedValue([]); process.env.PEXELS_API_KEY = 'key'; });

describe('name patterns', () => {
  it('finds every material whose name matches, ignoring case and accents', () => {
    expect(matchPattern(library, { startsWith: 'Secretary Phone', kind: 'image' }).map(item => item.id)).toEqual(['a1', 'a2', 'a10']);
    expect(matchPattern(library, { contains: 'scoala' }).map(item => item.id)).toEqual(['c1']);
    expect([matchPattern(library, {}), matchPattern(library, { startsWith: 'a' })]).toEqual([[], []]);
    expect(matchPattern(library, { startsWith: 'secretary', limit: 2 }).map(item => item.id)).toEqual(['a1', 'a2']);
  });
});

describe('planning', () => {
  it('joins the numbered choices with the patterns and limits the searches', async () => {
    generate.mockResolvedValue(answer({ numbers: [5, 99, 1], namePatterns: [{ startsWith: 'secretary phone', kind: 'image' }], missing: ' ',
      stock: [{ type: 'image', query: 'office', count: 50 }, { type: 'audio', query: 'x' }, { type: 'video', query: 'city', count: 12 }, { type: 'image', query: 'late' }] }));
    const plan = await planMaterials({ brief: 'b', library, stockAvailable: true });
    expect(plan.assets.map(item => item.id).sort()).toEqual(['a1', 'a10', 'a2', 'c1']);
    // At most 12 for one search and 20 together.
    expect(plan.stock.map(item => [item.query, item.count])).toEqual([['office', 12], ['city', 8]]);
    expect(plan.missing).toBe('');
    const [instructions, input] = generate.mock.calls[0][0];
    expect(instructions.text).toContain('Describing a look, even as "stock style", is not asking to search');
    expect(input.text).toContain('5 | image | Siglă ȘCOALĂ.png | from the website lumi.bot');
  });
});

describe('a brief that says how many', () => {
  it('gets that many, even if the model listed them all', async () => {
    generate.mockResolvedValue(answer({ numbers: [1, 2, 3, 4, 5], namePatterns: [{ startsWith: 'secretary phone', kind: 'image', limit: 2 }] }));
    const plan = await planMaterials({ brief: 'doar 2 imagini', library, stockAvailable: false });
    expect(plan.assets.map(item => item.id).sort()).toEqual(['a1', 'a2', 'b1', 'c1']);
  });
});

describe('materials for a brief', () => {
  it('offers what the version does not have yet, never links to videos', async () => {
    generate.mockResolvedValue(answer({ namePatterns: [{ startsWith: 'secretary' }] }));
    const result = await materialsForBrief({ projectId: 'p', brief: 'colaj cu secretary, plus @[x](a2)', skip: ['a10'] });
    expect(generate.mock.calls[0][0][1].text).not.toMatch(/Pexels 2\.jpg|Pexels 10\.jpg|secretary phone talk/);
    expect(result.assets.map(item => item.id).sort()).toEqual(['a1', 'b1']);
    expect(result).toMatchObject({ found: [], problems: [] });
    expect(gather).not.toHaveBeenCalled();
  });
  it('asks nothing when there is nothing to choose from and nothing to search', async () => {
    expect(await materialsForBrief({ projectId: 'empty', brief: 'un video despre cursuri' })).toEqual({ assets: [], found: [], problems: [] });
    expect(generate).not.toHaveBeenCalled();
  });
  it('searches when asked, and says what is missing or short', async () => {
    generate.mockResolvedValue(answer({ stock: [{ type: 'image', query: 'teacher', count: 3 }], missing: 'poze cu echipa' }));
    gather.mockResolvedValue([{ asset: asset('n1', 'teacher 1'), purpose: 'intro' }]);
    const onSearch = vi.fn();
    const result = await materialsForBrief({ projectId: 'empty', brief: 'caută imagini potrivite pe Pexels', orientation: 'portrait', onSearch });
    expect(onSearch).toHaveBeenCalled();
    expect(gather.mock.calls[0]).toMatchObject(['empty', [{ query: 'teacher', count: 3 }], { orientation: 'portrait' }]);
    expect(result.found).toHaveLength(1);
    expect(result.problems).toEqual(['Nu am găsit în „Materiale”: poze cu echipa', 'Pe Pexels am găsit 1 din 3 materiale potrivite.']);
    delete process.env.PEXELS_API_KEY;
    gather.mockClear();
    expect((await materialsForBrief({ projectId: 'empty', brief: 'search stock' })).problems.at(-1)).toContain('PEXELS_API_KEY');
    expect(gather).not.toHaveBeenCalled();
  });
});
