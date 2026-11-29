import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SceneEditor from './SceneEditor.jsx';
import { layoutScenes, moveItem } from './sceneTimeline.js';

const scenes = [
  { id: 'a', start: 0, duration: 4, title: 'Unu', media: [], texts: [{ index: 0, tag: 'h1', value: 'Unu' }] },
  { id: 'b', start: 4, duration: 5, title: 'Doi', media: [], texts: [{ index: 0, tag: 'h2', value: 'Doi' }] },
];
const item = (id, kind, tag, texts = [], more = {}) => ({ id, kind, tag, label: texts[0] || tag, depth: kind === 'scene' ? 0 : 1, parentId: kind === 'scene' ? null : 'e1', texts: texts.map((value, index) => ({ index, value })), src: '', style: {}, anim: null, ...more });
const elements = { a: [item('e1', 'scene', 'section'), item('e2', 'text', 'h1', ['Unu'])], b: [item('e3', 'scene', 'section'), item('e4', 'text', 'h2', ['Doi'], { parentId: 'e3' })] };
const data = { width: 1280, height: 720, duration: 9, timingEditable: true, narrationDuration: 8, scenes, elements, fonts: ['Arial', 'Montserrat'], assets: [{ id: 'm1', name: 'Logo', kind: 'image', url: '/logo.png' }], source: '<html>doc</html>', code: { a: '<section id="a"></section>', b: '<section id="b"></section>' } };

afterEach(() => vi.unstubAllGlobals());

describe('scene timeline', () => {
  it('places reordered scenes one after another', () => {
    expect(layoutScenes(scenes, moveItem(scenes, 1, 0)).map(item => [item.id, item.start])).toEqual([['b', 0], ['a', 5]]);
  });

  it('opens on the clicked scene, resizes by drag and keyboard, and saves the edits', async () => {
    const fetcher = vi.fn(async url => ({ ok: true, json: async () => url.endsWith('/apply') ? { videoId: 'new' } : url.endsWith('/draft') ? { html: '<html></html>' } : data }));
    vi.stubGlobal('fetch', fetcher);
    const onSaved = vi.fn();
    render(<SceneEditor videoId="v" initialSceneId="b" onClose={() => {}} onSaved={onSaved} />);
    expect(await screen.findByText('Scena 2 din 2')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Salvează ca versiune nouă' });
    expect(save).toBeDisabled();

    // Default zoom is 60px per second.
    const handle = screen.getByRole('slider', { name: 'Durata scenei 1' });
    fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, clientX: 240 }));
    fireEvent(window, new MouseEvent('pointermove', { clientX: 120 }));
    fireEvent(window, new MouseEvent('pointerup'));
    expect(handle).toHaveAttribute('aria-valuenow', '2');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle).toHaveAttribute('aria-valuenow', '2.1');
    expect(screen.getByRole('status')).toHaveTextContent('Finalul ei va fi tăiat');

    // Resizing selected the first scene; go back to the second one.
    fireEvent.click(screen.getByRole('button', { name: 'Scena 2: Doi' }));
    fireEvent.change(screen.getByLabelText('Titlu 1'), { target: { value: 'Doi nou' } });
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ videoId: 'new' }));
    const body = JSON.parse(fetcher.mock.calls.find(([url]) => url.endsWith('/apply'))[1].body);
    expect(body).toEqual({ scenes: [{ id: 'a', duration: 2.1 }, { id: 'b', duration: 5 }], ops: [{ type: 'setText', id: 'e4', index: 0, value: 'Doi nou' }] });
  });
});
