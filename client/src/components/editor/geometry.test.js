import { describe, it, expect, vi } from 'vitest';
import { alignedPosition, anchorShift, pair, parsePair, resizeRect, snap, snapLines } from './geometry.js';
import { showStyles } from './liveStyles.js';
import { dropPlace, keyMove } from './LayerList.jsx';
import { elementsAt, momentShowing } from './previewDom.js';

const frame = { width: 1280, height: 720 };

describe('geometry', () => {
  it('reads and writes translations', () => {
    expect([parsePair('12px -4px'), parsePair('7px'), parsePair('none'), parsePair(undefined)]).toEqual([[12, -4], [7, 0], [0, 0], [0, 0]]);
    expect(pair(1.04, -2.26)).toBe('1px -2.3px');
  });
  it('sticks to the middle, the margins and other elements when close enough', () => {
    const lines = snapLines(frame, [{ x: 100, y: 500, width: 200, height: 40 }]);
    // Centre of a 200 wide box at 536 is 636: 4 px from the middle of the frame.
    expect(snap({ x: 536, y: 200, width: 200, height: 50 }, lines, 6)).toMatchObject({ dx: 4, dy: 0, guides: { x: 640, y: null } });
    expect(snap({ x: 300, y: 46, width: 90, height: 50 }, lines, 6)).toEqual({ dx: 0, dy: -3, guides: { x: 300, y: 43 } });
    expect(snap({ x: 410, y: 200, width: 31, height: 31 }, lines, 3).guides).toEqual({ x: null, y: null });
  });
  it('resizes from a handle, keeping the ratio when asked, and keeps the other side still', () => {
    const start = { x: 10, y: 10, width: 200, height: 100 };
    expect(resizeRect(start, 'e', 50, 30, true)).toEqual({ width: 250, height: 100 });
    expect(resizeRect(start, 'nw', -40, -10, false)).toEqual({ width: 240, height: 110 });
    expect(resizeRect(start, 'se', 100, 10, true)).toEqual({ width: 300, height: 150 });
    expect(resizeRect(start, 'w', 900, 0, false).width).toBe(8);
    // The box grew around its centre; dragging the right side keeps the left one, the left side the right one.
    const after = { x: -15, y: 10, width: 250, height: 100 };
    expect(anchorShift(start, after, 'e')).toEqual({ dx: 25, dy: 0 });
    expect(anchorShift(start, after, 'w')).toEqual({ dx: -25, dy: 0 });
  });
  it('aligns inside the safe margin', () => {
    const rect = { width: 200, height: 100 };
    expect(['start', 'middle', 'end'].map(side => alignedPosition(rect, frame, 'x', side))).toEqual([43, 540, 1037]);
    expect(alignedPosition(rect, frame, 'y', 'end')).toBe(577);
  });
});

describe('showing changes at once', () => {
  const player = html => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = html;
    return { iframeElement: { contentDocument: doc }, node: id => doc.querySelector(`[data-edit-id="${id}"]`) };
  };
  it('moves a plain element to the wanted place', () => {
    const view = player('<div data-edit-id="a" style="translate: 10px 5px; width: 100px"></div>');
    const applied = { translate: '10px 5px', width: '100px' };
    showStyles(view, 'a', { translate: '30px 25px', width: '140px' }, applied);
    expect([view.node('a').style.translate, view.node('a').style.width]).toEqual(['30px 25px', '140px']);
    showStyles(view, 'a', applied, applied);
    expect([view.node('a').style.translate, view.node('a').style.width]).toEqual(['10px 5px', '100px']);
  });
  it('adds only the difference when the animation has taken the translation over', () => {
    const view = player('<div data-edit-id="a" style="translate: none; scale: none"></div>');
    showStyles(view, 'a', { translate: '30px 25px', scale: '2' }, { translate: '10px 5px', scale: '1' });
    expect([view.node('a').style.translate, view.node('a').style.scale]).toEqual(['20px 20px', '2']);
    // Asking again gives the same picture, not a second step.
    showStyles(view, 'a', { translate: '30px 25px', scale: '2' }, { translate: '10px 5px', scale: '1' });
    expect(view.node('a').style.translate).toBe('20px 20px');
  });
  it('leaves untouched elements alone', () => {
    const view = player('<div data-edit-id="a"></div>');
    showStyles(view, 'a', { color: 'red' }, { color: 'red' });
    expect(view.node('a').getAttribute('style')).toBeNull();
  });
});

describe('picking on the picture', () => {
  it('reaches elements whose composition switched pointer events off', () => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = '<section class="clip" style="pointer-events:none" data-edit-id="s"><div data-edit-id="a"></div></section>';
    Object.defineProperty(doc, 'defaultView', { value: { innerWidth: 100, getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }) } });
    doc.elementsFromPoint = () => [doc.querySelector('div'), doc.querySelector('section')];
    const player = { iframeElement: { contentDocument: doc, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100 }) } };
    expect(elementsAt(player, 1, 1)).toEqual(['a', 's']);
    elementsAt(player, 1, 1);
    expect(doc.querySelectorAll('#www2video-hit-test')).toHaveLength(1);
    expect(doc.getElementById('www2video-hit-test').textContent).toContain('pointer-events: auto !important');
  });
});

describe('the element tree', () => {
  const item = (id, parentId, more = {}) => ({ id, parentId, movable: true, container: false, kind: 'text', ...more });
  const items = [item('s', null, { movable: false, container: true, kind: 'scene' }), item('v', 's', { movable: false, kind: 'video' }),
    item('box', 's', { container: true, kind: 'box' }), item('in', 'box'), item('a', 's'), item('b', 's')];
  it('offers only drops that make sense', () => {
    expect([0.1, 0.5, 0.9].map(share => dropPlace(items, 'a', 'box', share))).toEqual(['before', 'inside', 'after']);
    expect([0.2, 0.8].map(share => dropPlace(items, 'a', 'b', share))).toEqual(['before', 'after']);
    expect(dropPlace(items, 'a', 's', 0.1)).toBe('inside');
    expect([dropPlace(items, 'box', 'in', 0.5), dropPlace(items, 'box', 'box', 0.5), dropPlace(items, 'v', 'box', 0.5), dropPlace(items, 'a', 'v', 0.5), dropPlace(items, 's', 'box', 0.5)]).toEqual([null, null, null, null, null]);
  });
  it('moves with the keyboard too', () => {
    expect(keyMove(items, 'a', 'ArrowUp')).toEqual({ targetId: 'box', position: 'before' });
    expect(keyMove(items, 'a', 'ArrowDown')).toEqual({ targetId: 'b', position: 'after' });
    expect(keyMove(items, 'a', 'ArrowRight')).toEqual({ targetId: 'box', position: 'inside' });
    expect(keyMove(items, 'in', 'ArrowLeft')).toEqual({ targetId: 'box', position: 'after' });
    expect([keyMove(items, 'box', 'ArrowUp'), keyMove(items, 'a', 'ArrowLeft'), keyMove(items, 'b', 'ArrowRight'), keyMove(items, 'v', 'ArrowUp')]).toEqual([null, null, null, null]);
  });
});

describe('showing the element being edited', () => {
  // A collage: each picture is opaque only in its own half second of a scene from 2 s to 4 s.
  const collage = () => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = '<section class="clip" style="opacity:0.01"><div><img data-edit-id="a"></div><div><img data-edit-id="c"></div><div style="display:none"><img data-edit-id="never"></div></section>';
    Object.defineProperty(doc, 'defaultView', { value: { getComputedStyle: node => node.style } });
    const [first, third] = doc.querySelectorAll('section > div');
    const seek = vi.fn(time => { first.style.opacity = time >= 2 && time < 2.5 ? '1' : '0'; third.style.opacity = time >= 3 && time < 3.5 ? '1' : '0'; });
    return { seek, player: { iframeElement: { contentDocument: doc, contentWindow: { __timelines: { main: { seek } } } } } };
  };
  it('goes to the middle of the time the element is on screen', () => {
    const { player } = collage();
    expect(momentShowing(player, 'a', 2, 4, 3.6)).toBeCloseTo(2.25, 1);
    expect(momentShowing(player, 'c', 2, 4, 2.1)).toBeCloseTo(3.25, 1);
  });
  it('stays where it is when the element already shows, and gives up when it never does', () => {
    const { player, seek } = collage();
    expect(momentShowing(player, 'c', 2, 4, 3.4)).toBe(3.4);
    expect(seek).toHaveBeenCalledTimes(1);
    expect([momentShowing(player, 'never', 2, 4, 3), momentShowing(player, 'missing', 2, 4, 3), momentShowing(null, 'a', 2, 4, 3)]).toEqual([null, null, null]);
  });
});
