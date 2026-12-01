import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import SceneEditor from '../SceneEditor.jsx';
import { toHex } from './ElementInspector.jsx';
import { elementAt } from './previewDom.js';

const item = (id, kind, tag, texts = [], more = {}) => ({ id, kind, tag, label: texts[0] || (kind === 'scene' ? 'Fundalul scenei' : tag), depth: kind === 'scene' ? 0 : 1, parentId: kind === 'scene' ? null : 'e1', texts: texts.map((value, index) => ({ index, value })), src: '', style: {}, anim: null, ...more });
const scene = (id, start, title) => ({ id, start, duration: 4, title, media: [], texts: [] });
const data = {
  width: 1280, height: 720, duration: 8, timingEditable: true, narrationDuration: null, voice: 'Kore', narrationText: '',
  script: { voice: 'Kore', style: '', segments: [{ id: 'l1', sceneId: 'b', offset: 0.2, text: 'Replica a doua', direction: '', key: 'k', duration: 1 }] },
  scenes: [scene('a', 0, 'Unu'), scene('b', 4, 'Doi')],
  elements: { a: [item('e1', 'scene', 'section'), item('e2', 'text', 'h1', ['Unu'], { style: { 'font-size': '40px' } })], b: [item('e3', 'scene', 'section')] },
  fonts: ['Arial', 'Montserrat'], assets: [{ id: 'm1', name: 'Logo', kind: 'image', url: '/logo.png' }],
  source: '<html>doc</html>', code: { a: '<section id="a">vechi</section>', b: '<section id="b"></section>' },
};
let fetcher, draftResult;
const bodies = path => fetcher.mock.calls.filter(([url]) => url.endsWith(path)).map(([, options]) => JSON.parse(options.body));
const response = (body, ok = true) => ({ ok, json: async () => body });

beforeEach(() => {
  draftResult = null;
  fetcher = vi.fn(async url => url.endsWith('/apply') ? response({ videoId: 'new' })
    : url.endsWith('/draft') ? draftResult || response({ html: '<html></html>' }) : response(data));
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const open = async () => {
  const onSaved = vi.fn();
  render(<SceneEditor videoId="v" initialSceneId="a" onClose={() => {}} onSaved={onSaved} />);
  await screen.findByText('Scena 1 din 2');
  return onSaved;
};
const tree = () => within(screen.getByRole('list', { name: 'Elementele scenei' }));
const save = async onSaved => {
  fireEvent.click(screen.getByRole('button', { name: 'Salvează ca versiune nouă' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  return bodies('/apply').at(-1);
};

describe('element editing', () => {
  it('changes the style and animation of a selected element, with undo and redo', async () => {
    const onSaved = await open();
    fireEvent.click(tree().getByRole('button', { name: 'Unu' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Stil' }));
    expect(screen.getByLabelText('Mărime (px)')).toHaveValue(40);
    fireEvent.change(screen.getByLabelText('Font'), { target: { value: 'Montserrat' } });
    fireEvent.change(screen.getByLabelText('Culoare text'), { target: { value: '#ff0000' } });
    fireEvent.change(screen.getByLabelText('Culoare text'), { target: { value: '#00ff00' } });
    fireEvent.change(screen.getByLabelText('Mărime (px)'), { target: { value: '72' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Animație' }));
    fireEvent.change(screen.getByLabelText('Cum apare'), { target: { value: 'from-left' } });
    fireEvent.change(screen.getByLabelText('Începe la (s în scenă)'), { target: { value: '1' } });
    // Undo removes the whole animation step, redo brings it back.
    fireEvent.click(screen.getByRole('button', { name: 'Anulează modificarea' }));
    expect(screen.getByLabelText('Cum apare')).toHaveValue('original');
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(screen.getByLabelText('Cum apare')).toHaveValue('from-left');
    expect((await save(onSaved)).ops).toEqual([
      { type: 'setStyle', id: 'e2', styles: { 'font-family': 'Montserrat' } },
      { type: 'setStyle', id: 'e2', styles: { color: '#00ff00' } },
      { type: 'setStyle', id: 'e2', styles: { 'font-size': '72px' } },
      { type: 'setAnimation', id: 'e2', animation: { type: 'from-left', at: 1, duration: 0.6 } },
    ]);
  });

  it('adds elements and materials, moves, duplicates and deletes them', async () => {
    const onSaved = await open();
    const pick = name => { fireEvent.click(screen.getByRole('button', { name: 'Adaugă element' })); fireEvent.click(screen.getByRole('button', { name })); };
    expect(screen.queryByRole('group', { name: 'Elemente de adăugat' })).not.toBeInTheDocument();
    pick('Stea');
    expect(screen.queryByRole('group', { name: 'Elemente de adăugat' })).not.toBeInTheDocument();
    pick('Pictogramă 🚀');
    pick('Imagine / video');
    fireEvent.click(screen.getByRole('button', { name: 'Logo' }));
    fireEvent.click(tree().getByRole('button', { name: 'Unu' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Poziție' }));
    // Without a picture to measure, coordinates cannot be typed; the arrows still move.
    expect(screen.getByLabelText('X (de la stânga)')).toBeDisabled();
    fireEvent.keyDown(window, { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyDown(window, { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('button', { name: 'Duplică elementul' }));
    fireEvent.click(tree().getByRole('button', { name: 'Unu' }));
    fireEvent.keyDown(window, { key: 'Delete' });
    const { ops } = await save(onSaved);
    expect(ops.map(op => op.type)).toEqual(['add', 'add', 'add', 'setStyle', 'duplicate', 'delete']);
    expect(ops[0]).toMatchObject({ sceneId: 'a', kind: 'star' });
    expect(ops[1]).toMatchObject({ kind: 'emoji', emoji: '🚀' });
    expect(ops[2]).toMatchObject({ kind: 'image', assetId: 'm1' });
    expect(ops[0].newId).toMatch(/^n[a-z0-9]{3,20}$/);
    // The nudges count as one step.
    expect(ops[3]).toEqual({ type: 'setStyle', id: 'e2', styles: { translate: '-20px 1px' } });
    expect(ops[5]).toEqual({ type: 'delete', id: 'e2' });
  });

  it('changes order and parent by dragging in the tree, or with Alt and the arrows', async () => {
    const rows = [data.elements.a[0], item('e5', 'box', 'div', [], { label: 'Cutie', movable: true, container: true }), item('e2', 'text', 'h1', ['Unu'], { movable: true })];
    const before = data.elements.a;
    data.elements.a = rows;
    try {
      const onSaved = await open();
      const row = name => tree().getByRole('button', { name });
      row('Cutie').getBoundingClientRect = () => ({ top: 100, height: 20 });
      const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
      fireEvent.dragStart(row('Unu'), { dataTransfer });
      fireEvent.dragOver(row('Cutie'), { dataTransfer, clientY: 110 });
      fireEvent.drop(row('Cutie'), { dataTransfer, clientY: 110 });
      fireEvent.keyDown(row('Unu'), { key: 'ArrowUp', altKey: true });
      expect(row('Fundalul scenei')).toHaveAttribute('draggable', 'false');
      expect((await save(onSaved)).ops).toEqual([
        { type: 'move', id: 'e2', targetId: 'e5', position: 'inside' },
        { type: 'move', id: 'e2', targetId: 'e5', position: 'before' },
      ]);
    } finally { data.elements.a = before; }
  });

  it('shows the structure returned by the preview and deletes a scene with its lines', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    draftResult = response({ html: '<html></html>', scenes: [scene('a', 0, 'Unu')], elements: { a: [...data.elements.a, item('nnew', 'text', 'div', ['Text nou'])] }, source: '', code: {} });
    const onSaved = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Scena 2: Doi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Șterge scena' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Scena 2: Doi' })).not.toBeInTheDocument(), { timeout: 3000 });
    expect(screen.queryByRole('button', { name: /Replica 1/ })).not.toBeInTheDocument();
    expect(tree().getByRole('button', { name: 'Text nou' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Șterge scena' })).toBeDisabled();
    const body = await save(onSaved);
    expect(body).toEqual({ ops: [{ type: 'deleteScene', sceneId: 'b' }] });
  });

  it('names materials, keeps the chosen one selected and sends the replacement', async () => {
    const [old, next] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
    const before = { assets: data.assets, elements: data.elements.a };
    data.assets = [{ id: old, name: 'secretara 1', kind: 'image', url: '/1.jpg' }, { id: next, name: 'secretara 2', kind: 'image', url: '/2.jpg' }, { id: 'v', name: 'clip', kind: 'video', url: '/v.mp4' }];
    data.elements.a = [before.elements[0], item('e9', 'image', 'img', [], { label: `${old}.jpg`, src: `media/${old}.jpg`, movable: true })];
    try {
      const onSaved = await open();
      // The tree and the list speak of materials by name, not by file.
      fireEvent.click(tree().getByRole('button', { name: 'secretara 1' }));
      const list = screen.getByLabelText('Materialul afișat');
      expect(list).toHaveValue(old);
      expect([...list.options].map(option => option.textContent)).toEqual(['secretara 1', 'secretara 2']);
      fireEvent.change(list, { target: { value: next } });
      expect(screen.getByLabelText('Materialul afișat')).toHaveValue(next);
      expect(screen.getByRole('img', { name: 'Materialul ales: secretara 2' })).toHaveAttribute('src', '/2.jpg');
      expect((await save(onSaved)).ops).toEqual([{ type: 'setSource', id: 'e9', assetId: next }]);
    } finally { data.assets = before.assets; data.elements.a = before.elements; }
  });

  it('applies code only when the server accepts it', async () => {
    const onSaved = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Cod' }));
    const code = screen.getByLabelText('Cod HTML');
    expect(code).toHaveValue('<section id="a">vechi</section>');
    fireEvent.change(code, { target: { value: '<section id="a"><div></section>' } });
    draftResult = response({ error: 'Eticheta <div> nu este închisă.' }, false);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Aplică în previzualizare' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('nu este închisă');
    expect(screen.getByRole('button', { name: 'Salvează ca versiune nouă' })).toBeDisabled();
    draftResult = null;
    fireEvent.change(code, { target: { value: '<section id="a">nou</section>' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Aplică în previzualizare' })); });
    expect(screen.queryByLabelText('Cod HTML')).not.toBeInTheDocument();
    expect((await save(onSaved)).ops).toEqual([{ type: 'setSceneCode', sceneId: 'a', code: '<section id="a">nou</section>' }]);
  });
});

describe('preview helpers', () => {
  it('reads colours for the colour inputs', () => {
    expect([toHex('rgb(255, 0, 16)'), toHex('#abc'), toHex('#11223344'), toHex('rgba(0, 0, 0, 0)'), toHex('')]).toEqual(['#ff0010', '#aabbcc', '#112233', '#000000', '#000000']);
  });
  it('prefers content over the scene that covers it', () => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = '<video data-edit-id="v"></video><section class="clip" data-edit-id="s"><h1 data-edit-id="t"><b>x</b></h1></section>';
    Object.defineProperty(doc, 'defaultView', { value: { innerWidth: 1280, getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }) } });
    const player = { iframeElement: { contentDocument: doc, getBoundingClientRect: () => ({ left: 10, top: 20, width: 640 }) } };
    const at = vi.fn(() => [doc.querySelector('section'), doc.querySelector('video')]);
    doc.elementsFromPoint = at;
    expect(elementAt(player, 110, 120)).toBe('v');
    expect(at).toHaveBeenCalledWith(200, 200);
    doc.elementsFromPoint = () => [doc.querySelector('b'), doc.querySelector('section')];
    expect(elementAt(player, 110, 120)).toBe('t');
    doc.elementsFromPoint = () => [doc.querySelector('section')];
    expect(elementAt(player, 110, 120)).toBe('s');
  });
});
