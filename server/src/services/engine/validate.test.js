import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateComposition, unsafeScripts, describeProblems } from './validate.js';
import { finalizeComposition, isCompleteComposition } from './finalize.js';

const page = ({ body = '<h1>Titlu</h1>', second = '<p>Doi</p>', head = '', script = '', duration = 8 } = {}) => `<!DOCTYPE html><html><head><script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>${head}</head><body><div id="root" data-composition-id="main" data-start="0" data-width="720" data-height="1280" data-duration="${duration}">
<section id="a" class="clip" data-start="0" data-duration="4" data-track-index="1" style="position:absolute; inset:0">${body}</section>
<section id="b" class="clip" data-start="4" data-duration="4" data-track-index="1" style="position:absolute; inset:0">${second}</section></div><script>window.__timelines={main:{}};${script}</script></body></html>`;
let dir;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'validate-'));
  await fs.mkdir(path.join(dir, 'media'));
  for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) await fs.writeFile(path.join(dir, 'media', name), 'x');
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));
const validate = async (html, options = {}, engine = {}) => {
  await fs.writeFile(path.join(dir, 'index.html'), html);
  return validateComposition({ engine: { workDir: dir, lintFindings: async () => ({ checked: true, findings: [] }), ...engine }, ...options });
};
const codes = result => result.problems.map(item => item.code);

describe('validating a composition', () => {
  it('accepts one that meets everything asked', async () => {
    const result = await validate(page({ body: '<img src="media/a.jpg"><div style="background:url(media/b.jpg)"></div>' }), { required: ['media/a.jpg', 'media/b.jpg'], allowed: ['media/a.jpg', 'media/b.jpg'], duration: 8 });
    expect(result).toEqual({ problems: [], checked: true });
  });
  // The failures seen in real videos.
  it('rejects invented file names', async () => {
    expect(codes(await validate(page({ body: '<img src="media/secretary_phone_1.jpg">' })))).toEqual(['missing_files']);
  });
  it('rejects materials that were not chosen, and chosen ones that are not shown', async () => {
    const result = await validate(page({ body: '<img src="media/a.jpg"><img src="media/c.jpg"><!-- media/b.jpg -->' }), { required: ['media/a.jpg', 'media/b.jpg'], allowed: ['media/a.jpg', 'media/b.jpg'] });
    expect(codes(result)).toEqual(['unplanned_media', 'unused_materials']);
    expect(describeProblems(result.problems)).toContain('2. [unused_materials] Show every one of these materials, clearly visible: media/b.jpg.');
  });
  it('rejects text in a scene that must have none, also inside drawings', async () => {
    expect(codes(await validate(page(), { textFree: [1] }))).toEqual(['text_in_text_free_scene']);
    expect(codes(await validate(page({ second: '<svg><text>Salut</text></svg>' }), { textFree: [1] }))).toEqual(['text_in_text_free_scene']);
    expect(codes(await validate(page({ second: '<div></div><svg><circle r="4"/></svg>' }), { textFree: [1, 7] }))).toEqual([]);
  });
  it('rejects words that were not planned, however they are split', async () => {
    const texts = ['Titlu', 'Învățați limba română de oriunde', 'lumi.bot', 'Încearcă acum'];
    const body = '<h1><span>Î</span><span>n</span>vățați limba română <em>DE ORIUNDE</em></h1><p>lumi.bot · Încearcă acum →</p>';
    expect(codes(await validate(page({ body, second: '<h2>Titlu</h2>' }), { texts }))).toEqual([]);
    const result = await validate(page({ body: '<h1>Titlu</h1><small>[ 01 // RO ]</small>', second: '<p>Ediția 2025</p>' }), { texts });
    expect(codes(result)).toEqual(['unplanned_text']);
    expect(result.problems[0].message).toContain('scene 1: "[ 01 // RO ]", scene 2: "Ediția 2025"');
  });
  it('rejects a wrong length and passes on the static validator, saying when it could not check', async () => {
    const result = await validate(page(), { duration: 12 }, { lintFindings: async () => ({ checked: true, findings: [{ code: 'video_nested', message: 'Move the video.' }] }) });
    expect(codes(result)).toEqual(['wrong_duration', 'lint:video_nested']);
    expect((await validate(page(), {}, { lintFindings: async () => ({ checked: false, findings: [] }) })).checked).toBe(false);
  });
  it('rejects scripts from unknown places or using the network', async () => {
    const html = page({ head: '<script src="https://evil.example/x.js"></script>', script: 'fetch("/api/projects")' });
    expect(codes(await validate(html))).toEqual(['unknown_script', 'network_access']);
    for (const script of ['new WebSocket("wss://x")', 'navigator.sendBeacon("/a")', 'await import("https://x/y.js")', 'new XMLHttpRequest()', 'window.parent.fetch("/api/x")', 'top.location = "https://x"']) expect(unsafeScripts(page({ script })), script).toHaveLength(1);
    expect(unsafeScripts(page({ script: 'const box = rect.top.toString(); node.parent.children.push(1)' }))).toEqual([]);
    expect(unsafeScripts(page({ head: '<script src="//unpkg.com/a.js"></script><script src="assets/local.js"></script><script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.186.0/build/three.module.js"}}</script>' }))).toEqual([]);
  });
});

describe('finishing a composition', () => {
  it('removes fences and fills in what the renderer needs', () => {
    const html = finalizeComposition('```html\n<!DOCTYPE html><html><head></head><body><div id="root" style="background:#123456"><section id="a" class="clip" data-start="0" data-duration="5">x</section></div><script></script></body></html>\n```', { width: 720, height: 1280, duration: 5 });
    expect(html).not.toContain('```');
    expect(html).toContain('data-composition-id="main"');
    expect(html).toContain('gsap.min.js');
    expect(html).toContain('window.__timelines');
    expect(isCompleteComposition(html)).toBe(true);
    expect(isCompleteComposition('<!DOCTYPE html><html><body><div id="root"')).toBe(false);
  });
});
