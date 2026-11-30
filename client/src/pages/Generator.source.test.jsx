import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import Generator from './Generator.jsx';
import { I18nProvider } from '../i18n/useTranslation.jsx';
import { sourceOf, looseLinkOf, validInterval } from '../sourceVideo.js';

const link = 'https://www.youtube.com/watch?v=PmkWP0muTqI';
const clip = { id: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'interviu.mp4', kind: 'video', url: '/c.mp4' };
const settings = { rights: true, narration: true, duration: 90, from: '', to: '', frames: 70 };
const video = { id: 'bbbbbbbb-2222-4222-8222-222222222222', name: 'Titlul $& [sursei]', kind: 'youtube', url: link, youtube: { url: link, author: 'Autor', ...settings } };
const mention = `@[Titlul](${video.id})`;
const projectWith = (...assets) => ({ id: 'p', name: 'P', brief: '', settings: {}, assets, versions: [] });
let fetcher;
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  fetcher = vi.fn(async url => ({ ok: true, json: async () => url.startsWith('/api/video/source-info') ? { title: video.name, author: 'Autor' }
    : url.endsWith('/assets/youtube') ? video : url === '/api/video/generate' ? { videoId: 'v', status: 'generating' } : {} }));
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => vi.unstubAllGlobals());

const show = (project, props = {}) => render(<I18nProvider><Generator project={project} {...props} /></I18nProvider>);
const write = value => fireEvent.change(screen.getByRole('textbox', { name: 'Brief' }), { target: { value } });
const generate = () => screen.getByRole('button', { name: /Generează script/ });
const requests = url => fetcher.mock.calls.filter(([address]) => address === url);
const body = url => JSON.parse(requests(url).at(-1)[1].body);
const sent = async () => { await waitFor(() => expect(requests('/api/video/generate').length).toBeGreaterThan(0)); return body('/api/video/generate').options; };

describe('video recap', () => {
  it('finds a mentioned YouTube material, a link not added yet, or an uploaded clip to summarise', () => {
    expect(sourceOf(`prezintă ${mention}`, [video])).toEqual({ key: video.id, link: video });
    expect(sourceOf(`sumar de la ${link}`, [video])).toBeNull();
    expect(looseLinkOf(`sumar de la (https://youtu.be/PmkWP0muTqI?si=1)`)).toEqual({ found: 'https://youtu.be/PmkWP0muTqI?si=1', id: 'PmkWP0muTqI', url: link });
    expect(looseLinkOf(`pune ${link} pe ecran`)).toBeNull();
    expect(sourceOf(`sumar al @[i](${clip.id})`, [clip])).toEqual({ key: clip.id, asset: clip });
    expect(sourceOf(`pune @[i](${clip.id}) pe fundal`, [clip])).toBeNull();
    expect([validInterval('', ''), validInterval('1:00', '2:00'), validInterval('90', '1:00'), validInterval('x', '')]).toEqual([true, true, false, false]);
  });

  it('summarises a mentioned material with the choices saved with it', async () => {
    show(projectWith(video));
    write(`Fă un sumar al ${mention}`);
    const box = screen.getByRole('region', { name: 'Video sursă' });
    expect(within(box).getByText('90 s · cu narațiune · tot videoclipul · 70 cadre')).toBeInTheDocument();
    expect(within(box).queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.click(generate());
    const options = await sent();
    expect(options).toMatchObject({ duration: 90, useAudio: true, projectId: 'p', assetIds: [video.id] });
    expect(options).not.toHaveProperty('sourceRights');
    expect(options).not.toHaveProperty('sourceFrames');
  });

  it('changes the choices from the brief, and waits for the rights confirmation', async () => {
    const unconfirmed = { ...video, youtube: { ...video.youtube, rights: false } };
    show(projectWith(unconfirmed));
    write(`sumar ${mention}`);
    expect(generate()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Setări video' }));
    const dialog = screen.getByRole('dialog', { name: 'Setările video-sumarului' });
    expect(within(dialog).getByRole('checkbox', { name: /Am dreptul/ })).not.toBeChecked();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Am dreptul/ }));
    fireEvent.change(within(dialog).getByLabelText('De la'), { target: { value: '2:00' } });
    fireEvent.change(within(dialog).getByLabelText('Până la'), { target: { value: '1:00' } });
    expect(within(dialog).getByRole('button', { name: 'Salvează' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Până la'), { target: { value: '3:00' } });
    fireEvent.change(within(dialog).getByLabelText('Cadre pentru AI'), { target: { value: '40' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvează' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const url = `/api/projects/p/assets/${video.id}`;
    expect(requests(url)[0][1].method).toBe('PATCH');
    expect(body(url)).toEqual({ youtube: { ...settings, rights: true, from: '2:00', to: '3:00', frames: 40 } });
  });

  it('offers to add a link written in the brief, then mentions the new material', async () => {
    const onProjectRefresh = vi.fn(async () => {});
    show(projectWith(), { onProjectRefresh });
    write(`Creează un sumar de la ${link} te rog`);
    expect(generate()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Adaugă în materiale' }));
    const dialog = screen.getByRole('dialog', { name: 'Video de pe YouTube' });
    expect(within(dialog).getByRole('checkbox', { name: /Am dreptul/ })).toBeChecked();
    await within(dialog).findByText(video.name);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adaugă în materiale' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Brief' })).toHaveValue(`Creează un sumar de la @[Titlul $& sursei](${video.id}) te rog`));
    expect(body('/api/projects/p/assets/youtube')).toEqual({ url: link, settings: { rights: true, narration: true, duration: 60, from: '', to: '', frames: 100 } });
    expect(onProjectRefresh).toHaveBeenCalled();
  });

  it('keeps the choices of an uploaded clip in the brief, confirmed unless unticked', async () => {
    show(projectWith(clip));
    write(`sumar @[i](${clip.id})`);
    const rights = screen.getByRole('checkbox', { name: /Am dreptul/ });
    expect(rights).toBeChecked();
    fireEvent.click(rights);
    expect(generate()).toBeDisabled();
    fireEvent.click(rights);
    fireEvent.change(screen.getByLabelText('Durata sumarului (sec)'), { target: { value: '90' } });
    fireEvent.change(screen.getByLabelText('De la'), { target: { value: '1:00:00 ' } });
    fireEvent.change(screen.getByLabelText('Cadre pentru AI'), { target: { value: '40' } });
    fireEvent.click(generate());
    expect(await sent()).toMatchObject({ sourceRights: true, duration: 90, useAudio: true, sourceFrom: '1:00:00', sourceTo: '', sourceFrames: 40 });
  });

  it('leaves an ordinary brief as before', async () => {
    show(projectWith(video));
    write(`Un video despre cursuri, cu ${link} pe ecran`);
    expect(screen.queryByRole('region', { name: 'Video sursă' })).not.toBeInTheDocument();
    fireEvent.click(generate());
    const options = await sent();
    expect(options).not.toHaveProperty('sourceRights');
    expect(options).toMatchObject({ duration: 10, useAudio: false });
  });
});
