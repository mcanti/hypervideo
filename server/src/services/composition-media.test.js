import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const adjust = vi.fn();
vi.mock('./composition-adjust.js', () => ({ adjustComposition: (...args) => adjust(...args) }));
const { missingMedia, repairMissingMedia } = await import('./composition-media.js');

const page = body => `<!DOCTYPE html><html><head><script src="https://cdn.example/gsap.js"></script></head><body><div id="root" data-composition-id="main" data-width="720" data-height="1280" data-duration="4"><section id="a" class="clip" data-start="0" data-duration="4">${body}</section></div><script>window.__timelines={main:{}}</script></body></html>`;
let dir, file;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'media-check-')); file = path.join(dir, 'index.html');
  await fs.mkdir(path.join(dir, 'media'));
  await fs.writeFile(path.join(dir, 'media', 'real.jpg'), 'x'); await fs.writeFile(path.join(dir, 'media', 'two words.jpg'), 'x');
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));
beforeEach(() => adjust.mockReset());

describe('files a composition names', () => {
  it('lists only the local ones that do not exist, from tags and backgrounds', async () => {
    const html = page(`<img src="media/real.jpg"><img src="media/two%20words.jpg?v=2"><img src="media/secretary_1.jpg"><img src="media/secretary_1.jpg">
      <video src="./media/clip.mp4"></video><div style="background-image:url('media/back.png')"></div><div style="background:url(media/real.jpg)"></div>
      <img src="https://example.com/a.jpg"><img src="/api/projects/p/assets/x/file"><img src="data:image/png;base64,AA=="><img src="">`);
    expect(await missingMedia(html, dir)).toEqual(['media/secretary_1.jpg', 'media/clip.mp4', 'media/back.png']);
    const hidden = page(`<!-- <img src="media/commented.jpg"> --><video poster="media/poster.jpg" src="media/real.jpg"></video><img srcset="media/small.jpg 1x, media/real.jpg 2x">
      <svg><image href="media/in-svg.png"/></svg><script>const list = ['media/from-script.jpg', "https://example.com/media/remote.jpg"]; /* media/in-comment.jpg */</script>`);
    expect((await missingMedia(hidden, dir)).sort()).toEqual(['media/from-script.jpg', 'media/in-svg.png', 'media/poster.jpg', 'media/small.jpg']);
  });
  it('replaces them, and keeps the original if that does not help', async () => {
    await fs.writeFile(file, page('<img src="media/invented.jpg">'));
    adjust.mockResolvedValueOnce(page('<img src="media/other_invention.jpg">'));
    const onRetry = vi.fn();
    expect(await repairMissingMedia({ file, prompt: 'p', assets: [], onRetry })).toEqual(['media/invented.jpg']);
    expect(await fs.readFile(file, 'utf8')).toContain('invented.jpg');
    expect(onRetry).toHaveBeenCalledWith(['media/invented.jpg']);
    adjust.mockResolvedValueOnce(page('<img src="media/real.jpg">'));
    expect(await repairMissingMedia({ file, prompt: 'p', assets: [] })).toEqual([]);
    expect(await fs.readFile(file, 'utf8')).toContain('media/real.jpg');
    expect(adjust.mock.calls.at(-1)[0].instruction).toContain('do not exist: media/invented.jpg');
    adjust.mockClear();
    expect(await repairMissingMedia({ file, prompt: 'p', assets: [] })).toEqual([]);
    expect(adjust).not.toHaveBeenCalled();
  });
});
