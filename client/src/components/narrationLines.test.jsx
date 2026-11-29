import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SceneEditor from './SceneEditor.jsx';
import { openScript, placeLines, isFresh, anchorAt, fittedDurations } from './narrationLines.js';

const blocks = [{ id: 'a', start: 0, duration: 2 }, { id: 'b', start: 2, duration: 3 }];
const saved = { voice: 'Kore', style: 'cald', segments: [
  { id: 'x', sceneId: 'a', offset: 0.2, text: 'Prima', direction: '', key: 'k1', duration: 2.5 },
  { id: 'y', sceneId: 'b', offset: 0.2, text: 'A doua', direction: 'lent', key: 'k2', duration: 1 },
] };
const scenes = blocks.map(block => ({ ...block, title: block.id, media: [], texts: [] }));
const data = { width: 1280, height: 720, duration: 5, timingEditable: true, narrationDuration: 4, voice: 'Kore', script: saved, narrationText: '', scenes };

afterEach(() => vi.unstubAllGlobals());

describe('narration lines', () => {
  it('follow their scenes, push each other and ask for longer scenes', () => {
    const placed = placeLines(openScript(saved), blocks);
    expect(placed.map(item => [item.start, item.end, item.overflow])).toEqual([[0.2, 2.7, 0.7], [2.8, 3.8, 0]]);
    expect(fittedDurations(placed, blocks).map(item => item.duration)).toEqual([3, 3]);
    expect(anchorAt(blocks, 2.54)).toEqual({ sceneId: 'b', offset: 0.5 });
  });
  it('need new audio when words, delivery or voice change', () => {
    const script = openScript(saved);
    expect(isFresh(script, script.segments[0])).toBe(true);
    expect(isFresh({ ...script, voice: 'Puck' }, script.segments[0])).toBe(false);
    expect(isFresh(script, { ...script.segments[0], direction: 'rar' })).toBe(false);
  });
  it('gives one line its own voice, leaves the others on the narration voice and can undo it', async () => {
    vi.stubGlobal('Audio', class { play() { return Promise.resolve(); } pause() {} });
    const fetcher = vi.fn(async url => ({ ok: true, json: async () => url === '/api/speech' ? { key: 'k3', duration: 1.4 } : url.endsWith('/apply') ? { videoId: 'new' } : url.endsWith('/draft') ? { html: '<html></html>' } : data }));
    vi.stubGlobal('fetch', fetcher);
    const onSaved = vi.fn();
    render(<SceneEditor videoId="v" focusNarration onClose={() => {}} onSaved={onSaved} />);
    const own = await screen.findByLabelText('Vocea acestei replici');
    expect(own).toHaveValue('');
    expect(screen.getByRole('option', { name: 'Ca la narare (Kore)' })).toBeInTheDocument();
    fireEvent.change(own, { target: { value: 'Puck' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generează și ascultă' }));
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url === '/api/speech')).toBe(true));
    expect(JSON.parse(fetcher.mock.calls.find(([url]) => url === '/api/speech')[1].body).voice).toBe('Puck');
    await screen.findByRole('button', { name: 'Ascultă' });
    // The narration voice changes: this line keeps its own and stays up to date.
    fireEvent.change(screen.getByLabelText('Voce pentru replicile fără voce proprie'), { target: { value: 'Aoede' } });
    expect(screen.getByRole('button', { name: 'Ascultă' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvează ca versiune nouă' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(fetcher.mock.calls.find(([url]) => url.endsWith('/apply'))[1].body);
    expect(body.narration.voice).toBe('Aoede');
    expect(body.narration.segments.map(line => line.voice)).toEqual(['Puck', undefined]);
    fireEvent.change(own, { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Generează și ascultă' })).toBeInTheDocument();
  });
  it('edits what a line says and how, generates it and saves the script', async () => {
    const play = vi.fn(() => Promise.resolve());
    vi.stubGlobal('Audio', class { play = play; pause() {} });
    const fetcher = vi.fn(async url => ({ ok: true, json: async () => url === '/api/speech' ? { key: 'k3', duration: 1.4 } : url.endsWith('/apply') ? { videoId: 'new' } : url.endsWith('/draft') ? { html: '<html></html>' } : data }));
    vi.stubGlobal('fetch', fetcher);
    const onSaved = vi.fn();
    render(<SceneEditor videoId="v" focusNarration onClose={() => {}} onSaved={onSaved} />);
    const words = await screen.findByLabelText('Ce spune (cuvânt cu cuvânt)');
    expect(words).toHaveValue('Prima');
    fireEvent.change(words, { target: { value: 'Prima, rescrisă' } });
    fireEvent.click(screen.getByRole('button', { name: 'entuziast' }));
    fireEvent.click(screen.getByRole('button', { name: 'Generează și ascultă' }));
    await waitFor(() => expect(play).toHaveBeenCalled());
    const speech = JSON.parse(fetcher.mock.calls.find(([url]) => url === '/api/speech')[1].body);
    expect(speech).toEqual({ voice: 'Kore', style: 'cald', direction: 'entuziast', text: 'Prima, rescrisă' });
    expect(await screen.findByRole('button', { name: 'Ascultă' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Altă dublă' }));
    await waitFor(() => expect(JSON.parse(fetcher.mock.calls.filter(([url]) => url === '/api/speech').at(-1)[1].body).take).toBe(1));
    await screen.findByRole('button', { name: 'Altă dublă' });
    fireEvent.click(screen.getByRole('button', { name: 'Salvează ca versiune nouă' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(fetcher.mock.calls.find(([url]) => url.endsWith('/apply'))[1].body);
    expect(body.narration).toMatchObject({ voice: 'Kore', style: 'cald', segments: [{ id: 'x', sceneId: 'a', text: 'Prima, rescrisă', direction: 'entuziast', take: 1 }, { id: 'y', text: 'A doua' }] });
    expect(body.narration.segments[0]).not.toHaveProperty('key');
  });
});
