import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { normalizeCompositionDuration, readCompositionDuration } from './composition-duration.js';
import { applySubtitleComposition } from './subtitle-composition.js';

const base = '<!doctype html><html><body><div id="root" data-composition-id="main" data-duration="10"><section class="clip" data-start="0" data-duration="10"></section></div><script>window.__timelines["main"]={};</script></body></html>';

describe('composition duration', () => {
  it('uses the declared root duration and normalizes idempotently after other scripts', () => {
    const normalized = normalizeCompositionDuration(base);
    expect(normalized).toContain('data-composition-id="main" data-duration="10"');
    expect(normalized.lastIndexOf('www2video-duration:start')).toBeGreaterThan(normalized.indexOf('window.__timelines["main"]={}'));
    expect(normalizeCompositionDuration(normalized)).toBe(normalized);
    expect(readCompositionDuration(normalized)).toBe(10);
  });
  it('honors the requested initial duration, then preserves later narration extensions', () => {
    const generated = normalizeCompositionDuration(base, 5);
    expect(readCompositionDuration(generated)).toBe(5);
    const edited = applySubtitleComposition(generated, [], {}, 12);
    expect(readCompositionDuration(normalizeCompositionDuration(edited))).toBe(12);
    expect(normalizeCompositionDuration(edited)).toContain('data-duration="12"');
  });
  it('infers missing legacy metadata from timed clips, ignoring comments and script strings', () => {
    const legacy = '<html><body><!-- <div data-composition-id="fake" data-duration="99"> --><div data-composition-id="root"><section data-start="3" data-duration="2"></section></div><script>const ignored="<span data-start=\"9\" data-duration=\"30\">";</script></body></html>';
    expect(readCompositionDuration(legacy)).toBe(5);
    expect(readCompositionDuration(normalizeCompositionDuration(legacy, undefined, 8))).toBe(8);
    expect(readCompositionDuration(normalizeCompositionDuration(legacy, 12))).toBe(12);
  });
  it('extends only a short matching timeline and reads current duration at runtime', () => {
    const normalized = normalizeCompositionDuration(base);
    const script = normalized.match(/<!-- www2video-duration:start -->\s*<script>([\s\S]*?)<\/script>/)[1];
    const calls = [], timeline = { duration:()=>1.1, set:(...args)=>calls.push(args) };
    const root = { getAttribute:name => name === 'data-composition-id' ? 'main' : '12' };
    vm.runInNewContext(script, {document:{querySelector:()=>root},window:{__timelines:{main:timeline}}});
    expect(calls).toHaveLength(1); expect(calls[0][2]).toBe(12);
    timeline.duration=()=>15; vm.runInNewContext(script, {document:{querySelector:()=>root},window:{__timelines:{main:timeline}}});
    expect(calls).toHaveLength(1);
  });
  it('leaves unrecognized documents alone', () => {
    expect(normalizeCompositionDuration('<html><body>not a composition</body></html>')).toBe('<html><body>not a composition</body></html>');
  });
});
