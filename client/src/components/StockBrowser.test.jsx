import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import StockBrowser from './StockBrowser.jsx';

const item = { type: 'audio', id: 'abc', title: 'Pian calm', author: 'Ion', license: 'CC BY 3.0', duration: 61, preview: 'https://x/a.mp3', pageUrl: 'https://x/a', provider: 'Openverse' };

afterEach(() => vi.unstubAllGlobals());

describe('StockBrowser', () => {
  it('searches the chosen type and imports a result by ID', async () => {
    const fetcher = vi.fn(async (url) => ({ ok: true, json: async () => url.startsWith('/api/stock') ? { items: url.includes('type=audio') ? [item] : [], hasMore: false } : { id: 'asset' } }));
    vi.stubGlobal('fetch', fetcher);
    const onAdded = vi.fn();
    render(<StockBrowser projectId="p1" assets={[]} defaultOrientation="portrait" onAdded={onAdded} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Termen de căutare'), { target: { value: 'piano' } });
    fireEvent.click(screen.getByRole('button', { name: 'Caută' }));
    await waitFor(() => expect(fetcher.mock.calls[0][0]).toBe('/api/stock/search?type=video&query=piano&page=1&locale=ro&orientation=portrait'));
    fireEvent.click(screen.getByRole('button', { name: 'Audio' }));
    expect(await screen.findByText('Pian calm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Adaugă în materiale/ }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: 'asset' }));
    const [url, options] = fetcher.mock.calls.at(-1);
    expect(url).toBe('/api/projects/p1/assets/stock');
    expect(JSON.parse(options.body)).toEqual({ type: 'audio', id: 'abc', query: 'piano' });
  });
  it('shows the server message and marks items already in the project', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ error: 'Limita gratuită a fost atinsă.' }) })));
    render(<StockBrowser projectId="p1" assets={[]} onAdded={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Termen de căutare'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Caută' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Limita gratuită');
  });
});
