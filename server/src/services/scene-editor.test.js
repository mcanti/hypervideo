import { describe, it, expect } from 'vitest';
import { describeScenes, applySceneEdits } from './scene-editor.js';

const html = `<!DOCTYPE html><html><head><style>h1{color:red}</style></head><body>
<div id="root" data-composition-id="main" data-width="1280" data-height="720" data-duration="9">
<video id="bg" data-scene="b" src="media/b.mp4" data-start="4" data-duration="5" data-track-index="0"></video>
<section id="a" class="clip" data-start="0" data-duration="4"><h1>Primul &amp; titlu</h1><p>Rand<br>doi</p></section>
<section id="b" class="clip" data-start="4" data-duration="5"><!-- nota --><h2> Al doilea </h2><img src="assets/x.png"></section>
<audio id="narration" src="audio/narration.wav" data-start="0" data-duration="8"></audio>
</div>
<script>const x = "<p>nu</p>";</script>
</body></html>`;

describe('describeScenes', () => {
  it('lists scenes with decoded texts and media', () => {
    const result = describeScenes(html);
    expect(result).toMatchObject({ duration: 9, width: 1280, timingEditable: true, narrationDuration: 8 });
    expect(result.scenes.map(scene => scene.title)).toEqual(['Primul & titlu', 'Al doilea']);
    expect(result.scenes[0].texts.map(text => text.value)).toEqual(['Primul & titlu', 'Rand', 'doi']);
    expect(result.scenes[1].media.map(item => item.kind)).toEqual(['video', 'image']);
  });
});

describe('applySceneEdits', () => {
  it('rewrites only the edited text and escapes it', () => {
    const out = applySceneEdits(html, { texts: [{ sceneId: 'b', index: 0, original: 'Al doilea', value: 'Nou <b> & $1' }] });
    expect(out.html).toContain('<h2> Nou &lt;b&gt; &amp; $1 </h2>');
    expect(out.html).toContain('Primul &amp; titlu');
    expect(out.timingChanged).toBe(false);
  });
  it('rejects an edit based on outdated text', () => {
    expect(() => applySceneEdits(html, { texts: [{ sceneId: 'a', index: 0, original: 'altceva', value: 'x' }] })).toThrow(/changed/);
  });
  it('retimes scenes, their media, the total and the narration', () => {
    const out = applySceneEdits(html, { scenes: [{ id: 'a', duration: 2 }, { id: 'b', duration: 5 }] });
    expect(out.duration).toBe(7);
    expect(out.html).toContain('id="b" class="clip" data-start="2" data-duration="5"');
    expect(out.html).toContain('data-start="2" data-duration="5" data-track-index="0"');
    expect(out.html).toContain('data-width="1280" data-height="720" data-duration="7"');
    expect(out.html).toContain('data-duration="7" data-full-duration="8"');
    expect(out.html).toContain('"b":{"end":9,"startShift":-2,"endShift":-2}');
    // Lengthening again restores the narration that had been trimmed.
    expect(applySceneEdits(out.html, { scenes: [{ id: 'a', duration: 6 }, { id: 'b', duration: 5 }] }).html).toContain('data-duration="8" data-full-duration="8"');
  });
  it('reorders scenes', () => {
    const out = applySceneEdits(html, { scenes: [{ id: 'b', duration: 5 }, { id: 'a', duration: 4 }] });
    expect(describeScenes(out.html).scenes.map(scene => [scene.id, scene.start])).toEqual([['b', 0], ['a', 5]]);
  });
  it('rejects missing scenes and invalid durations', () => {
    expect(() => applySceneEdits(html, { scenes: [{ id: 'a', duration: 4 }] })).toThrow(/exactly once/);
    expect(() => applySceneEdits(html, { scenes: [{ id: 'a', duration: 0 }, { id: 'b', duration: 5 }] })).toThrow(/between/);
  });
});
