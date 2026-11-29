import { describe, it, expect } from 'vitest';
import { repairComposition } from './composition-repair.js';
import { applyWatermark } from './watermark.js';
import { defaultSettings } from './settings-store.js';

const page = body => `<!DOCTYPE html><html><head></head><body>
<div id="bg-fallback" style="position:fixed;inset:0;background:#080d0b;z-index:-1;"></div>
<div id="root" data-composition-id="main" data-start="0" data-width="720" data-height="1280" data-duration="8">${body}</div>
<img src="data:image/png;base64,AAAA" style="position:absolute" alt="watermark" />
</body></html>`;
const scene = (id, start, inner = '', style = 'position:absolute; inset:0; background:#111') => `<section id="${id}" class="clip" data-start="${start}" data-duration="4" data-track-index="1" style="${style}">${inner}</section>`;
const video = '<video src="media/a.mp4" autoplay muted playsinline data-start="0" data-duration="2.5" style="position:absolute; inset:0; width:100%; z-index:1"></video>';

describe('repairComposition', () => {
  it('replaces the element that was mistaken for the composition root', () => {
    const out = repairComposition(page(scene('scene-0', 0)));
    expect(out).not.toContain('id="bg-fallback"');
    expect(out).toContain('html,body{margin:0;background:#080d0b;}');
  });
  it('moves a nested background video to the stage with an ID and scene timing', () => {
    const out = repairComposition(page(scene('scene-0', 0) + scene('scene-1', 4, `${video}<h1>Salut</h1>`)));
    const tag = out.match(/<video[^>]*>/)[0];
    expect(out.indexOf('<video')).toBeLessThan(out.indexOf('<section id="scene-1"'));
    for (const part of ['id="scene-1-video-0"', 'data-scene="scene-1"', 'data-start="4"', 'data-duration="4"', 'data-track-index="0"', 'z-index:0']) expect(tag).toContain(part);
    expect(tag).not.toContain('autoplay');
    expect(out.match(/<section id="scene-1"[^>]*>/)[0]).toContain('background:transparent');
    expect(repairComposition(out)).toBe(out);
  });
  it('leaves an inline video that does not fill the scene where it is', () => {
    const input = page(scene('scene-0', 0, '<video id="small" src="a.mp4" style="width:200px"></video>'));
    expect(repairComposition(input)).toContain('<video id="small" src="a.mp4" style="width:200px"></video></section>');
  });
});

describe('applyWatermark', () => {
  const html = page(scene('scene-0', 0));
  const mark = changes => ({ ...defaultSettings().watermark, ...changes });
  it('removes the legacy logo and places configured text inside the root', () => {
    const out = applyWatermark(html, mark({ type: 'text', text: '<ACME>', position: 'top-left' }));
    expect(out).not.toContain('alt="watermark"');
    expect(out).toContain('&lt;ACME&gt;');
    expect(out).toContain('left:22px;top:22px');
    expect(out.indexOf('www2video-watermark:end')).toBeLessThan(out.lastIndexOf('</div>'));
  });
  it('is idempotent and can be switched off', () => {
    const once = applyWatermark(html, mark({}));
    expect(applyWatermark(once, mark({}))).toBe(once);
    expect(applyWatermark(once, mark({ enabled: false }))).not.toContain('www2video-watermark');
  });
});
