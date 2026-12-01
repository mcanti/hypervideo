import { describe, it, expect } from 'vitest';
import { annotate, applyOps, describeElements, parseStyle } from './element-editor.js';
import { applySceneEdits, describeScenes } from './scene-editor.js';
import { repairComposition } from './composition-repair.js';
import { applyWatermark } from './watermark.js';
import { defaultSettings } from './settings-store.js';

const page = ({ script = '', first = '', second = '' } = {}) => `<!DOCTYPE html><html><head><style>.grad{background:linear-gradient(90deg,#f00,#00f)}</style>
<script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script></head><body>
<div id="root" data-composition-id="main" data-start="0" data-width="1280" data-height="720" data-duration="9">
<video id="bg" data-scene="b" src="media/b.mp4" muted data-start="4" data-duration="5" data-track-index="0"></video>
<section id="a" class="clip" data-start="0" data-duration="4" data-track-index="1" style="position:absolute; inset:0; background:url('data:image/png;base64,AA==')"><h1 id="t" class="grad title" style="font-family: &quot;Arial&quot;; color:#fff">Primul <span>cuvânt</span> aici</h1><div class="card"><p>Rând</p></div>${first}</section>
<section id="b" class="clip" data-start="4" data-duration="5" data-track-index="1" style="position:absolute; inset:0"><h2>Al doilea</h2>${second}</section>
</div>
<script>document.addEventListener("DOMContentLoaded",()=>{window.__timelines={};const tl=gsap.timeline({paused:true});tl.from("#a .title",{opacity:0},0.2);window.__timelines.main=tl;});${script}</script>
</body></html>`;
const find = (html, scene, predicate) => describeElements(html)[scene].find(predicate);
const idOf = (html, scene, label) => find(html, scene, item => item.label.startsWith(label)).id;
const base = annotate(repairComposition(page()));
const title = idOf(base, 'a', 'Primul');
const tagOf = (html, id) => html.match(new RegExp(`<[a-z0-9]+[^>]*data-edit-id="${id}"[^>]*>`))[0];

describe('element tree', () => {
  it('gives stable ids, skips the watermark and lists footage under its scene', () => {
    const marked = annotate(repairComposition(applyWatermark(page(), { ...defaultSettings().watermark, enabled: true, type: 'text', text: 'X' })));
    expect(marked).not.toMatch(/id="www2video-watermark"[^>]*data-edit-id/);
    expect(annotate(marked)).toBe(marked);
    const tree = describeElements(base);
    expect(tree.a.map(item => [item.kind, item.depth])).toEqual([['scene', 0], ['text', 1], ['text', 2], ['box', 1], ['text', 2]]);
    expect(tree.b.map(item => item.kind)).toEqual(['scene', 'video', 'text']);
    expect(tree.a[1].texts.map(text => text.value)).toEqual(['Primul', 'aici']);
  });
  it('splits style declarations without breaking url() or quotes', () => {
    expect(parseStyle("a: url('x;y'); b: 'p:q'; c: rgb(1, 2, 3)")).toEqual([['a', "url('x;y')"], ['b', "'p:q'"], ['c', 'rgb(1, 2, 3)']]);
  });
});

describe('editing elements', () => {
  it('changes text and style, loads a Google font once and keeps the colour visible on gradients', () => {
    const { html, changed } = applyOps(page(), [
      { type: 'setText', id: title, index: 1, value: 'acolo <b>' },
      { type: 'setStyle', id: title, styles: { 'font-family': 'Montserrat', color: '#00ff00', 'font-size': '64px' } },
      { type: 'setStyle', id: title, styles: { 'font-family': 'Montserrat' } },
    ]);
    expect(changed).toBe(true);
    expect(html).toMatch(/<span data-edit-id="e\d+">cuvânt<\/span> acolo &lt;b&gt;<\/h1>/);
    const tag = tagOf(html, title);
    for (const part of ['color: #00ff00', '-webkit-text-fill-color: #00ff00', 'font-size: 64px', "font-family: 'Montserrat', sans-serif"]) expect(tag).toContain(part);
    expect(tag).not.toContain('&amp;quot;');
    expect(html.match(/fonts\.googleapis\.com\/css2\?family=Montserrat/g)).toHaveLength(1);
  });
  it('refuses styles that could inject anything else', () => {
    for (const styles of [{ position: 'fixed' }, { color: 'red; background:url(x)' }, { background: 'url(https://x)' }, { width: 'expression(1)' }, { 'font-family': 'Comic' }]) {
      expect(() => applyOps(page(), [{ type: 'setStyle', id: title, styles }])).toThrow(/invalid|necunoscut/i);
    }
    expect(() => applyOps(page(), [{ type: 'eval' }])).toThrow(/necunoscută/);
  });
  it('removes and duplicates elements', () => {
    const card = idOf(base, 'a', 'card');
    const removed = applyOps(page(), [{ type: 'delete', id: card }]).html;
    expect(removed).not.toContain('class="card"');
    const copied = applyOps(page(), [{ type: 'duplicate', id: title, newId: 'ncopie' }]).html;
    expect(copied.match(/Primul/g)).toHaveLength(2);
    expect(copied.match(/id="t"/g)).toHaveLength(1);
    expect(tagOf(copied, 'ncopie')).toContain('translate: 24px 24px');
    expect(new Set([...copied.matchAll(/data-edit-id="([^"]+)"/g)].map(match => match[1])).size).toBe([...copied.matchAll(/data-edit-id=/g)].length);
  });
  it('adds text, shapes and materials, placing a video on the stage with its scene timing', () => {
    const assets = [{ id: 'v1', kind: 'video', mime: 'video/mp4' }, { id: 'i1', kind: 'image', mime: 'image/png' }];
    const result = applyOps(page(), [
      { type: 'add', sceneId: 'b', newId: 'ntext', kind: 'text' },
      { type: 'add', sceneId: 'b', newId: 'nform', kind: 'shape', shape: 'circle' },
      { type: 'add', sceneId: 'b', newId: 'nimg', kind: 'image', assetId: 'i1' },
      { type: 'add', sceneId: 'b', newId: 'nvid', kind: 'video', assetId: 'v1' },
      { type: 'setSource', id: idOf(base, 'b', 'b.mp4'), assetId: 'v1' },
    ], { assets, assetSrc: asset => `media/${asset.id}` });
    expect(describeElements(result.html).b.map(item => item.id)).toEqual(expect.arrayContaining(['ntext', 'nform', 'nimg', 'nvid']));
    const video = tagOf(result.html, 'nvid');
    for (const part of ['data-scene="b"', 'data-start="4"', 'data-duration="5"', 'data-track-index="100"', 'muted']) expect(video).toContain(part);
    expect(result.assetIds.sort()).toEqual(['i1', 'v1']);
    expect(() => applyOps(page(), [{ type: 'add', sceneId: 'b', newId: 'nx12', kind: 'image', assetId: 'v1' }], { assets })).toThrow(/Material/i);
  });
  it('deletes a scene with its footage and moves the later ones earlier', () => {
    const result = applyOps(page(), [{ type: 'deleteScene', sceneId: 'a' }]);
    expect(describeScenes(result.html)).toMatchObject({ duration: 5, scenes: [{ id: 'b', start: 0 }] });
    expect(result.html).toContain('id="bg" data-scene="b" src="media/b.mp4" muted data-start="0"');
    expect(result.deletedScenes).toEqual(['a']);
    const last = applyOps(page(), [{ type: 'deleteScene', sceneId: 'b' }]).html;
    expect(describeScenes(last).duration).toBe(4);
    expect(last).not.toContain('media/b.mp4');
    expect(() => applyOps(last, [{ type: 'deleteScene', sceneId: 'a' }])).toThrow(/cel puțin/);
  });
  it('hides a 3D canvas instead of removing what the script looks up', () => {
    const input = page({ first: '<canvas id="three-0"></canvas>', script: "import('https://cdn.jsdelivr.net/npm/three@0.186.0/build/three.module.js').then(THREE=>THREE.x)" });
    const canvas = find(annotate(repairComposition(input)), 'a', item => item.kind === 'canvas').id;
    const hidden = applyOps(input, [{ type: 'delete', id: canvas }]).html;
    expect(tagOf(hidden, canvas)).toContain('display: none');
    expect(describeElements(hidden).a.some(item => item.id === canvas)).toBe(false);
    const gone = applyOps(input, [{ type: 'deleteScene', sceneId: 'a' }]).html;
    expect(gone).toMatch(/<div id="a" hidden data-edit-removed[^>]*><canvas id="three-0"/);
    expect(describeScenes(gone).scenes.map(scene => scene.id)).toEqual(['b']);
  });
});

describe('animations and retiming', () => {
  it('adds the animation scripts only while an element uses them', () => {
    const op = { type: 'setAnimation', id: title, animation: { type: 'from-left', at: 0.5, duration: 0.8 } };
    const { html } = applyOps(page(), [op]);
    expect(find(html, 'a', item => item.id === title).anim).toEqual({ type: 'from-left', at: 0.5, duration: 0.8 });
    expect(html.indexOf('anim-patch')).toBeGreaterThan(html.indexOf('gsap.min.js'));
    expect(html.indexOf('anim-patch')).toBeLessThan(html.indexOf('tl.from('));
    expect(html.indexOf('anim-apply')).toBeGreaterThan(html.indexOf('tl.from('));
    expect(repairComposition(html)).toBe(html);
    // Scripts saved by an earlier version of the editor are replaced.
    expect(repairComposition(html.replace('run();if(!done){', 'if(0){'))).toBe(html);
    const again = applyOps(html, [op]).html;
    expect(again.match(/data-www2video="anim-apply"/g)).toHaveLength(1);
    const reset = applyOps(again, [{ type: 'setAnimation', id: title, animation: null }]).html;
    expect(reset).not.toContain('www2video="anim');
    expect(() => applyOps(page(), [{ ...op, animation: { type: 'spin', at: 0, duration: 1 } }])).toThrow(/Animație/);
  });
  it('waits for a timeline built later and repairs retiming saved before that', () => {
    const retimed = applySceneEdits(page(), { scenes: [{ id: 'a', duration: 2 }, { id: 'b', duration: 5 }] }).html;
    expect(retimed).toContain('data-www2video="retime"');
    expect(retimed).toContain("addEventListener('DOMContentLoaded',run)");
    const early = `<script>(function(){var root=document.querySelector('[data-composition-id]'),id=root&&root.getAttribute('data-composition-id'),t=id&&window.__timelines&&window.__timelines[id],changes={"b":{"end":9,"startShift":-2,"endShift":-2}};if(!t||!t.getChildren)return;t.getChildren(false,true,false).forEach(function(child){for(var i=0;i<1;i++){}});})();</script>`;
    const healed = repairComposition(page().replace('</body>', `${early}\n</body>`));
    expect(healed).toContain('data-www2video="retime"');
    expect(healed).toContain('"startShift":-2');
    expect(healed).not.toContain('if(!t||!t.getChildren)return;');
    expect(repairComposition(healed)).toBe(healed);
  });
});

describe('editing code', () => {
  it('replaces one section but keeps its id, timing and clip class', () => {
    const { html, codeChanged } = applyOps(page(), [{ type: 'setSceneCode', sceneId: 'b', code: '<section id="b" data-start="99" style="position:absolute"><h2>Scris de mână</h2><p>nou</p></section>' }]);
    expect(codeChanged).toBe(true);
    const section = html.match(/<section id="b"[^>]*>/)[0];
    for (const part of ['data-start="4"', 'data-duration="5"', 'data-track-index="1"', 'class="clip"', 'style="position:absolute"']) expect(section).toContain(part);
    expect(describeElements(html).b.map(item => item.label)).toEqual(expect.arrayContaining(['Scris de mână', 'nou']));
  });
  it('rejects broken or unsafe scene code and incomplete documents', () => {
    const bad = ['<section id="b"><div></section>', '<section id="b"></section><p>x</p>', '<section id="c"></section>', '<section id="b"><script>x()</script></section>', 'text'];
    for (const code of bad) expect(() => applyOps(page(), [{ type: 'setSceneCode', sceneId: 'b', code }]), code).toThrow();
    for (const html of ['<div></div>', page().replace('data-composition-id="main"', ''), page().replace(/__timelines/g, 'x'), page().replace(/class="clip"/g, '')]) expect(() => applyOps(page(), [{ type: 'setDocument', html }])).toThrow();
    expect(applyOps(page(), [{ type: 'setDocument', html: page().replace('Al doilea', 'Alt titlu') }]).html).toContain('Alt titlu');
  });
});

describe('adding and rearranging', () => {
  const add = (kind, more = {}) => applyOps(page(), [{ type: 'add', sceneId: 'a', newId: 'nnew1', kind, ...more }]).html;
  it('offers many kinds of element, named, centred and sized for the frame', () => {
    for (const [kind, name] of [['heading', 'Titlu'], ['subheading', 'Subtitlu'], ['paragraph', 'Paragraf'], ['list', 'Listă'], ['quote', 'Citat'], ['stat', 'Cifră mare'], ['badge', 'Etichetă'], ['button', 'Buton'],
      ['rect', 'Dreptunghi'], ['circle', 'Cerc'], ['line', 'Linie'], ['triangle', 'Triunghi'], ['diamond', 'Romb'], ['star', 'Stea'], ['arrow', 'Săgeată'], ['container', 'Container'], ['card', 'Card']]) {
      const html = add(kind);
      expect(find(html, 'a', item => item.id === 'nnew1'), kind).toMatchObject({ name, movable: true });
      expect(tagOf(html, 'nnew1'), kind).toMatch(/position:\s*absolute;\s*left:\s*\d+px;\s*top:\s*\d+px;\s*width:\s*\d+px/);
    }
    expect(tagOf(add('container'), 'nnew1').match(/z-index/g)).toHaveLength(1);
    expect(find(add('list'), 'a', item => item.label === 'Al doilea punct')).toBeTruthy();
    expect(add('emoji', { emoji: '🚀' })).toContain('>🚀</div>');
    expect(tagOf(add('heading', { color: '#111827' }), 'nnew1')).toContain('color:#111827');
    for (const wrong of [{ kind: 'emoji', emoji: '<b>' }, { kind: 'nu-exista' }, { kind: 'heading', color: 'red;x:url(1)' }, { kind: 'constructor' }]) {
      expect(() => add(wrong.kind, wrong), JSON.stringify(wrong)).toThrow(/invalidă|necunoscut/i);
    }
  });

  const card = idOf(base, 'a', 'card'), scene = describeElements(base).a[0].id, row = idOf(base, 'a', 'Rând');
  const move = (id, targetId, position, styles) => applyOps(page(), [{ type: 'move', id, targetId, position, ...(styles ? { styles } : {}) }]).html;
  const tree = html => describeElements(html).a.map(item => [item.label.split(' ')[0], item.depth]);

  it('changes the order and the parent, with the place given for it', () => {
    expect(tree(move(card, title, 'before'))).toEqual([['Fundalul', 0], ['card', 1], ['Rând', 2], ['Primul', 1], ['cuvânt', 2]]);
    const into = move(title, card, 'inside', { position: 'absolute', left: '12.5px', top: '-3px', width: '200px', right: 'auto', margin: '0px', 'z-index': null });
    expect(tree(into)).toEqual([['Fundalul', 0], ['card', 1], ['Rând', 2], ['Primul', 2], ['cuvânt', 3]]);
    expect(tagOf(into, title)).toContain('left: 12.5px');
    expect(tagOf(into, title)).toContain('position: absolute');
    expect(into.match(/data-edit-id="[^"]+"/g)).toHaveLength(base.match(/data-edit-id="[^"]+"/g).length);
    // Out of its container, back onto the scene.
    expect(tree(move(row, scene, 'inside'))).toEqual([['Fundalul', 0], ['Primul', 1], ['cuvânt', 2], ['card', 1], ['Rând', 1]]);
    expect(into).toContain('tl.from("#a .title"');
  });

  it('refuses moves that would break the composition', () => {
    const [other, video, heading] = describeElements(base).b;
    for (const [args, reason] of [[[card, row, 'inside'], /în el însuși/], [[card, card, 'before'], /în el însuși/], [[card, title, 'inside'], /nu poate conține/], [[scene, other.id, 'inside'], /timeline/],
      [[video.id, card, 'inside'], /video/i], [[card, video.id, 'after'], /video/i], [[card, scene, 'after'], /într-o scenă/], [[card, 'e999', 'before'], /destinație/], [[card, title, 'middle'], /invalidă/]]) {
      expect(() => move(...args), String(args)).toThrow(reason);
    }
    expect(() => move(title, card, 'inside', { position: 'fixed' })).toThrow(/invalidă/);
    expect(describeElements(move(card, heading.id, 'after')).b.some(item => item.id === card)).toBe(true);
    expect(describeElements(base).b[1]).toMatchObject({ kind: 'video', movable: false });
  });
});
