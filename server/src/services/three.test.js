import { describe, it, expect, vi, beforeEach, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const generate = vi.fn();
vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class { getGenerativeModel() { return { generateContent: generate }; } },
}));
const { usesThree, selectThreeSkills, threeGuide, threeEditGuide, trimSkill, SKILLS, THREE_MODULE } = await import('./three-skills.js');
const { staticProblems, verifyThree } = await import('./three-check.js');
const { renderTimeout } = await import('./hyperframes.js');
const { composeFromPrompt } = await import('./composer.js');
const { adjustComposition } = await import('./composition-adjust.js');

const answer = value => ({ response: { text: () => typeof value === 'string' ? value : JSON.stringify(value) } });
const page = (script, { duration = 10, width = 1280, height = 720 } = {}) => `<!DOCTYPE html><html><head>
<script type="importmap">{"imports":{"three":"${THREE_MODULE}"}}</script></head><body>
<div id="root" data-composition-id="main" data-start="0" data-width="${width}" data-height="${height}" data-duration="${duration}">
<section id="scene-0" class="clip" data-start="0" data-duration="${duration}" data-track-index="1"><canvas id="three-0"></canvas></section></div>
<script>window.__timelines = {};</script>
<script type="module">${script}</script></body></html>`;
const good = `import * as THREE from 'three'; // no requestAnimationFrame here
window.addEventListener('hf-seek', e => e.detail.time);`;
const flat = '<!DOCTYPE html><html><body><div id="root" data-composition-id="main" data-width="1280" data-height="720" data-duration="10"><h1>Trei idei</h1></div><script>window.__timelines = {}; Math.random();</script></body></html>';
const texts = call => call[0].map(part => part.text);

beforeAll(() => { process.env.GEMINI_API_KEY = 'test'; });
beforeEach(() => generate.mockReset());

describe('choosing the 3D skills', () => {
  it('recognizes compositions that use Three.js', () => {
    expect(usesThree(page(good))).toBe(true);
    expect(usesThree('<script src="https://cdn.jsdelivr.net/npm/three@0.160/build/three.min.js"></script>')).toBe(true);
    expect(usesThree(flat)).toBe(false);
  });
  it('asks the model, keeps only known topics and never calls it when 3D is off', async () => {
    expect(await selectThreeSkills({ brief: 'glob 3D', mode: 'off' })).toEqual({ use3d: false, skills: [] });
    expect(generate).not.toHaveBeenCalled();
    generate.mockResolvedValueOnce(answer({ use3d: true, skills: ['postprocessing', 'inventat', 'geometry', 'lighting'] }));
    expect(await selectThreeSkills({ brief: 'glob 3D' })).toEqual({ use3d: true, skills: ['fundamentals', 'postprocessing', 'geometry'] });
    generate.mockResolvedValueOnce(answer({ use3d: false, skills: [] }));
    expect((await selectThreeSkills({ brief: 'titluri animate' })).use3d).toBe(false);
  });
  it('does not block generation when the choice fails, and respects "always"', async () => {
    generate.mockRejectedValueOnce(new Error('503'));
    expect((await selectThreeSkills({ brief: 'x' })).use3d).toBe(false);
    generate.mockResolvedValueOnce(answer('not json'));
    expect(await selectThreeSkills({ brief: 'x', mode: 'on' })).toEqual({ use3d: true, skills: ['fundamentals', 'animation'] });
  });
  it('builds the guide from every bundled note, without WebGPU sections', async () => {
    for (const name of Object.keys(SKILLS)) {
      const guide = await threeGuide([name], { width: 1080, height: 1920 });
      expect(guide).toContain(`### Reference: ${name}`);
      expect(guide).toContain('renderer.setSize(1080, 1920, false)');
      expect(guide).toContain(THREE_MODULE);
      expect(guide).not.toMatch(/^## WebGPU and TSL/m);
    }
    expect(trimSkill('---\nname: a\n---\n# T\n## Use\nyes\n## WebGPU and TSL\nno\n## Common Mistakes\nkept')).toBe('# T\n## Use\nyes\n## Common Mistakes\nkept');
  });
  it('describes 3D when editing a 3D composition, even with 3D turned off', async () => {
    generate.mockResolvedValue(answer({ use3d: false }));
    expect(await threeEditGuide({ html: page(good), instruction: 'alt titlu', mode: 'off' })).toContain('THESE RULES WIN');
    expect(await threeEditGuide({ html: flat, instruction: 'alt titlu', mode: 'off' })).toBe('');
    expect(await threeEditGuide({ html: flat, instruction: 'alt titlu' })).toBe('');
  });
});

describe('prompts', () => {
  it('adds the rules to generation only for 3D requests', async () => {
    generate.mockResolvedValueOnce(answer({ use3d: true, skills: ['geometry'] })).mockResolvedValueOnce(answer(page(good)));
    const onThree = vi.fn();
    await composeFromPrompt('un glob 3D', { onThree });
    expect(texts(generate.mock.calls[1]).join('\n')).toContain('### Reference: geometry');
    expect(onThree).toHaveBeenCalledWith({ use3d: true, skills: ['fundamentals', 'geometry'] });
    generate.mockReset();
    generate.mockResolvedValueOnce(answer({ use3d: false })).mockResolvedValueOnce(answer(flat));
    await composeFromPrompt('trei idei');
    expect(texts(generate.mock.calls[1]).join('\n')).not.toContain('Three.js: rules');
  });
  it('adds the rules to an adjustment of a 3D composition', async () => {
    generate.mockResolvedValueOnce(answer({ use3d: true })).mockResolvedValueOnce(answer(page(good)));
    await adjustComposition({ html: page(good), instruction: 'mai multă lumină', prompt: 'glob' });
    expect(texts(generate.mock.calls[1])).toHaveLength(3);
  });
});

describe('checking 3D code', () => {
  let dir;
  beforeAll(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'three-')); });
  afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  const write = html => fs.writeFile(path.join(dir, 'index.html'), html);
  const read = () => fs.readFile(path.join(dir, 'index.html'), 'utf8');
  const bad = `import * as THREE from 'three'; function loop() { requestAnimationFrame(loop); Math.random(); }`;

  it('accepts code that follows the rules and names what breaks them', () => {
    expect(staticProblems(page(good))).toEqual([]);
    expect(staticProblems(flat)).toEqual([]);
    const problems = staticProblems(page(bad)).join(' ');
    for (const part of ['animation loop', 'Math.random', 'hf-seek']) expect(problems).toContain(part);
    expect(staticProblems(page(good).replace('0.186.0', '0.150.0')).join(' ')).toContain('import map');
  });
  it('does nothing for flat compositions or healthy 3D', async () => {
    const engine = { workDir: dir, check: vi.fn(async () => []) };
    await write(flat); expect(await verifyThree({ engine })).toEqual([]); expect(engine.check).not.toHaveBeenCalled();
    await write(page(good)); expect(await verifyThree({ engine })).toEqual([]); expect(generate).not.toHaveBeenCalled();
  });
  it('corrects browser errors once and keeps the working version', async () => {
    const engine = { workDir: dir, check: vi.fn().mockResolvedValueOnce(['THREE.GlobeGeometry is not a constructor']).mockResolvedValue([]) };
    await write(page(good));
    generate.mockResolvedValueOnce(answer({ use3d: true })).mockResolvedValueOnce(answer(page(`${good}\n// corrected`)));
    const onFix = vi.fn();
    expect(await verifyThree({ engine, prompt: 'glob', onFix })).toEqual([]);
    expect(onFix).toHaveBeenCalled();
    expect(await read()).toContain('// corrected');
    expect(texts(generate.mock.calls[1]).join('\n')).toContain('GlobeGeometry');
  });
  it('keeps the original when the correction drops the 3D or does not help', async () => {
    const engine = { workDir: dir, check: vi.fn(async () => ['boom']) };
    for (const revision of [flat.replace('<script>', '<script>window.__timelines={};'), page(good), 'nonsense']) {
      await write(page(good)); generate.mockReset();
      generate.mockResolvedValueOnce(answer({ use3d: true })).mockResolvedValueOnce(answer(revision));
      expect(await verifyThree({ engine })).toEqual(['boom']);
      expect(await read()).toBe(page(good));
    }
  });
  it('gives 3D renders more time the longer and larger they are', () => {
    expect(renderTimeout(flat)).toBe(300_000);
    expect(renderTimeout(page(good, { duration: 5 }))).toBe(300_000);
    expect(renderTimeout(page(good, { duration: 60 }))).toBe(1_800_000);
    expect(renderTimeout(page(good, { duration: 40, width: 1920, height: 1080 }))).toBe(2_700_000);
    expect(renderTimeout(page(good, { duration: 120, width: 3840, height: 2160 }))).toBe(3_600_000);
  });
});
