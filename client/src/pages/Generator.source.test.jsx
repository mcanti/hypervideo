import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import Generator from './Generator.jsx';
import { I18nProvider } from '../i18n/useTranslation.jsx';
import { sourceOf } from '../sourceVideo.js';

const link = 'https://www.youtube.com/watch?v=PmkWP0muTqI';
const clip = { id: 'aaaa-1111', name: 'interviu.mp4', kind: 'video', url: '/c.mp4' };
const project = { id: 'p', name: 'P', brief: '', settings: {}, assets: [clip], versions: [] };
let fetcher;
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  fetcher = vi.fn(async url => ({ ok: true, json: async () => url.startsWith('/api/video/source-info') ? { title: 'Titlul sursei', author: 'Autor' } : url === '/api/video/generate' ? { videoId: 'v', status: 'generating' } : {} }));
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => vi.unstubAllGlobals());

const show = () => render(<I18nProvider><Generator project={project} /></I18nProvider>);
const write = value => fireEvent.change(screen.getByRole('textbox', { name: 'Brief' }), { target: { value } });
const generate = () => screen.getByRole('button', { name: /Generează script/ });
const sent = () => JSON.parse(fetcher.mock.calls.find(([url]) => url === '/api/video/generate')[1].body).options;

describe('video recap', () => {
  it('finds a video link, or an uploaded clip to summarise', () => {
    expect(sourceOf(`sumar de la ${link}`)).toEqual({ key: 'PmkWP0muTqI', url: link });
    expect(sourceOf('sumar al @[i](aaaa-1111)', [clip])).toEqual({ key: 'aaaa-1111', asset: clip });
    expect(sourceOf('pune @[i](aaaa-1111) pe fundal', [clip])).toBeNull();
    expect(sourceOf('un video despre cursuri')).toBeNull();
  });

  it('shows the source, waits for the rights confirmation and sends the recap options', async () => {
    show();
    write(`Creează un sumar de la ${link}`);
    expect(await screen.findByText(/Titlul sursei · Autor/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(generate()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Am dreptul/ }));
    expect(generate()).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Durata sumarului (sec)'), { target: { value: '90' } });
    fireEvent.click(generate());
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url === '/api/video/generate')).toBe(true));
    expect(sent()).toMatchObject({ sourceRights: true, duration: 90, useAudio: true, projectId: 'p', sourceFrom: '', sourceTo: '', sourceFrames: 100 });
  });

  it('sends the part to analyse and the frame limit', async () => {
    show();
    write(`sumar ${link}`);
    fireEvent.click(screen.getByRole('checkbox', { name: /Am dreptul/ }));
    fireEvent.change(screen.getByLabelText('De la'), { target: { value: 'ab' } });
    expect(screen.getByLabelText('De la')).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(screen.getByLabelText('De la'), { target: { value: '1:00:00 ' } });
    fireEvent.change(screen.getByLabelText('Până la'), { target: { value: '1:10:00' } });
    expect(screen.getByLabelText('De la')).toHaveAttribute('aria-invalid', 'false');
    fireEvent.change(screen.getByLabelText('Cadre pentru AI'), { target: { value: '40' } });
    fireEvent.click(generate());
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url === '/api/video/generate')).toBe(true));
    expect(sent()).toMatchObject({ sourceFrom: '1:00:00', sourceTo: '1:10:00', sourceFrames: 40 });
  });

  it('asks again for another video and leaves an ordinary brief as before', async () => {
    show();
    write(`sumar ${link}`);
    fireEvent.click(screen.getByRole('checkbox', { name: /Am dreptul/ }));
    write('sumar https://youtu.be/dQw4w9WgXcQ');
    expect(screen.getByRole('checkbox', { name: /Am dreptul/ })).not.toBeChecked();
    expect(generate()).toBeDisabled();
    write('Un video despre cursuri');
    expect(screen.queryByRole('region', { name: 'Video sursă' })).not.toBeInTheDocument();
    fireEvent.click(generate());
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url === '/api/video/generate')).toBe(true));
    expect(sent()).not.toHaveProperty('sourceRights');
    expect(sent()).toMatchObject({ duration: 10, useAudio: false });
  });
});
