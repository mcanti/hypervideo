import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import StageOverlay from './StageOverlay.jsx';

/** A 1280×720 preview shown at half size, with elements whose boxes follow their styles. */
function preview() {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = '<section class="clip" data-edit-id="s"><div data-edit-id="a"></div><div data-edit-id="b"></div></section>';
  Object.defineProperty(doc, 'defaultView', { value: { innerWidth: 1280, innerHeight: 720, getComputedStyle: () => ({ visibility: 'visible', opacity: '1', display: 'block', position: 'absolute' }) } });
  const box = (id, x, y, width, height) => {
    const node = doc.querySelector(`[data-edit-id="${id}"]`);
    node.getBoundingClientRect = () => {
      const [dx = 0, dy = 0] = (node.style.translate || '').split(' ').map(parseFloat);
      const w = parseFloat(node.style.width) || width, h = parseFloat(node.style.height) || height;
      return { left: x + (dx || 0), top: y + (dy || 0), width: w, height: h };
    };
    Object.defineProperties(node, { offsetWidth: { get: () => parseFloat(node.style.width) || width }, offsetHeight: { get: () => parseFloat(node.style.height) || height } });
    return node;
  };
  box('s', 0, 0, 1280, 720); box('a', 100, 100, 200, 100); box('b', 700, 400, 100, 100);
  doc.elementsFromPoint = vi.fn(() => [doc.querySelector('[data-edit-id="a"]'), doc.querySelector('section')]);
  return { doc, iframeElement: { contentDocument: doc, getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }) } };
}
const items = [{ id: 's', kind: 'scene', label: 'Fundalul scenei', parentId: null }, { id: 'a', kind: 'box', label: 'Card', parentId: 's' }, { id: 'b', kind: 'image', label: 'Logo', parentId: 's' }];
const pointer = (type, x, y, more = {}) => act(() => { window.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, ...more })); });

function show(selectedId = null) {
  const player = preview(), props = { onSelect: vi.fn(), onCommit: vi.fn(), onPreview: vi.fn((id, styles) => Object.assign(player.doc.querySelector(`[data-edit-id="${id}"]`).style, styles)) };
  render(<StageOverlay player={player} items={items} selectedId={selectedId} styleOf={() => ({})} {...props} />);
  return { player, ...props };
}
const overlay = () => screen.getByTestId('stage-overlay');
const down = (target, x, y, more) => fireEvent(target, new MouseEvent('pointerdown', { clientX: x, clientY: y, bubbles: true, cancelable: true, ...more }));

describe('direct manipulation', () => {
  it('selects with a click and changes nothing', () => {
    const { onSelect, onCommit } = show();
    down(overlay(), 75, 75); pointer('pointermove', 76, 76); pointer('pointerup', 76, 76);
    expect(onSelect).toHaveBeenCalledWith('a');
    expect(onCommit).not.toHaveBeenCalled();
  });
  it('moves by dragging, in the pixels of the video, and shows where it is', () => {
    const { onCommit } = show('a');
    down(overlay(), 75, 75);
    // Half size: 50 screen pixels are 100 in the video.
    pointer('pointermove', 125, 105);
    expect(screen.getByRole('status')).toHaveTextContent('X 200 · Y 160');
    pointer('pointerup', 125, 105);
    expect(onCommit).toHaveBeenCalledWith('a', { translate: '100px 60px' });
  });
  it('sticks to the middle of the frame, unless Alt is held', () => {
    const { onCommit } = show('a');
    // The centre of the box would end 4 px left of the middle (640).
    down(overlay(), 75, 75); pointer('pointermove', 293, 75); pointer('pointerup', 293, 75);
    expect(onCommit.mock.calls[0][1]).toEqual({ translate: '440px 0px' });
    onCommit.mockClear();
    down(overlay(), 75, 75); pointer('pointermove', 291, 80, { altKey: true }); pointer('pointerup', 291, 80);
    expect(onCommit.mock.calls[0][1].translate).not.toBe('440px 0px');
  });
  it('resizes from a handle, keeping the opposite corner', () => {
    const { onCommit } = show('a');
    down(screen.getByRole('button', { name: 'Redimensionează din jos dreapta' }), 150, 100);
    pointer('pointermove', 200, 120); pointer('pointerup', 200, 120);
    expect(onCommit).toHaveBeenCalledWith('a', expect.objectContaining({ width: '300px', height: '140px', translate: '0px 0px' }));
  });
  it('has no handles for the scene and does not drag it', () => {
    const { player, onCommit } = show('s');
    expect(screen.queryByRole('button', { name: /Redimensionează/ })).not.toBeInTheDocument();
    player.doc.elementsFromPoint = () => [player.doc.querySelector('section')];
    down(overlay(), 10, 10); pointer('pointermove', 100, 100); pointer('pointerup', 100, 100);
    expect(onCommit).not.toHaveBeenCalled();
  });
});
