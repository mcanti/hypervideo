import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { I18nProvider } from '../i18n/useTranslation.jsx';
import Generator from './Generator.jsx';

class FakeSource {
  static CLOSED = 2;
  static all = [];
  constructor(url) { this.url = url; this.readyState = 0; FakeSource.all.push(this); }
  addEventListener() {}
  close() { this.readyState = 2; }
}
const push = (videoId, status) => act(() => FakeSource.all.filter(s => s.url.includes(`/${videoId}/`)).at(-1).onmessage({ data: JSON.stringify({ videoId, status }) }));

const version = (n, prompt, settings, instruction = '') => ({ id: `v${n}`, videoId: `video${n}`, prompt, instruction, settings, createdAt: '2026-01-01T00:00:00Z', assets: [] });
const first = version(1, 'Brief unu', { duration: 10, width: 1280, height: 720 });
const second = version(2, 'Brief doi', { duration: 20, width: 720, height: 1280 }, 'Mai lung');
const surprise = version(3, 'Brief surpriză', { duration: 20, width: 720, height: 1280 }, 'Surprinde-mă: Poveste. Alt ritm.');

function Harness({ id }) {
  const [project, setProject] = useState({ id, brief: '', settings: {}, assets: [], versions: [second, first] });
  const refresh = async () => { const next = { ...project, versions: [surprise, second, first] }; setProject(next); return next; };
  return <I18nProvider><Generator project={project} onProjectRefresh={refresh} /></I18nProvider>;
}

afterEach(() => { vi.unstubAllGlobals(); FakeSource.all = []; localStorage.clear?.(); });

describe('versions carry their own brief and settings', () => {
  it('loads the opened version and keeps unsent edits with their version', () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}), text: async () => '' })));
    render(<Harness id="switching" />);
    const brief = screen.getByRole('textbox', { name: 'Brief' });
    expect(brief).toHaveValue('Brief doi');
    expect(screen.getByText(/20s · 720×1280/)).toBeInTheDocument();
    fireEvent.change(brief, { target: { value: 'Brief doi, editat' } });
    expect(screen.getByText(/Modificat față de v2/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('v1 · Generare'));
    expect(brief).toHaveValue('Brief unu');
    expect(screen.getByText(/10s · 1280×720/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('v2 · Ajustare AI'));
    expect(brief).toHaveValue('Brief doi, editat');
    fireEvent.click(screen.getByRole('button', { name: 'Revino la v2' }));
    expect(brief).toHaveValue('Brief doi');
  });
  it('asks for a surprise and shows the new brief when it is ready', async () => {
    vi.stubGlobal('EventSource', FakeSource);
    const fetcher = vi.fn(async url => ({ ok: true, json: async () => url.endsWith('/surprise') ? { videoId: 'video3' } : {}, text: async () => '' }));
    vi.stubGlobal('fetch', fetcher);
    render(<Harness id="surprising" />);
    push('video2', 'composition_ready');
    fireEvent.click(screen.getByRole('button', { name: 'Surprinde-mă', hidden: true }));
    await waitFor(() => expect(FakeSource.all.some(s => s.url.includes('video3'))).toBe(true));
    const [url, options] = fetcher.mock.calls.find(([url]) => url.endsWith('/surprise'));
    expect(url).toBe('/api/video/video2/surprise');
    expect(JSON.parse(options.body)).toEqual({ projectId: 'surprising', parentVersionId: 'v2' });
    expect(screen.getByRole('textbox', { name: 'Brief' })).toHaveValue('Brief doi');
    push('video3', 'composition_ready');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Brief' })).toHaveValue('Brief surpriză'));
    expect(screen.getByText(/versiunii v3 · Surprinde-mă/)).toBeInTheDocument();
  });
  it('picks up the final brief of a job the user stopped watching', async () => {
    vi.stubGlobal('EventSource', FakeSource);
    vi.stubGlobal('fetch', vi.fn(async url => ({ ok: true, json: async () => url.endsWith('/surprise') ? { videoId: 'video3' } : {}, text: async () => '' })));
    // While the job runs the new version still carries the old brief.
    const provisional = version(3, 'Brief doi', second.settings, 'Surprinde-mă');
    let finished = false;
    function Running() {
      const [project, setProject] = useState({ id: 'away', brief: '', settings: {}, assets: [], versions: [second, first] });
      const refresh = async () => { const next = { ...project, versions: [finished ? surprise : provisional, second, first] }; setProject(next); return next; };
      return <I18nProvider><Generator project={project} onProjectRefresh={refresh} /></I18nProvider>;
    }
    render(<Running />);
    push('video2', 'composition_ready');
    fireEvent.click(screen.getByRole('button', { name: 'Surprinde-mă', hidden: true }));
    await screen.findByText('v3 · Surprinde-mă');
    fireEvent.click(screen.getByText('v1 · Generare'));
    finished = true;
    fireEvent.click(screen.getByText('v3 · Surprinde-mă'));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Brief' })).toHaveValue('Brief surpriză'));
    expect(screen.queryByText(/Modificat față de/)).not.toBeInTheDocument();
  });
  it('deletes a version after confirmation and moves to the one left', async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }), text: async () => '' }));
    vi.stubGlobal('fetch', fetcher);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    function Deleting() {
      const [project, setProject] = useState({ id: 'del', brief: '', settings: {}, assets: [], versions: [second, first] });
      const refresh = async () => { if (!fetcher.mock.calls.some(([, o]) => o?.method === 'DELETE')) return project; const next = { ...project, versions: [first] }; setProject(next); return next; };
      return <I18nProvider><Generator project={project} onProjectRefresh={refresh} /></I18nProvider>;
    }
    render(<Deleting />);
    const remove = screen.getByRole('button', { name: 'Șterge v2', hidden: true });
    fireEvent.click(remove);
    expect(fetcher.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(false);
    confirm.mockReturnValue(true);
    fireEvent.click(remove);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Șterge v2', hidden: true })).not.toBeInTheDocument());
    expect(fetcher.mock.calls.find(([, o]) => o?.method === 'DELETE')[0]).toBe('/api/projects/del/versions/v2');
    expect(screen.getByRole('textbox', { name: 'Brief' })).toHaveValue('Brief unu');
  });
});
