import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import GenerationProgress from './GenerationProgress.jsx';

afterEach(() => vi.useRealTimers());

describe('the progress of a job', () => {
  it('shows the current step with its running time and the finished steps, newest first', () => {
    vi.useFakeTimers({ now: 100_000 });
    render(<GenerationProgress progress={{ message: 'AI scrie compoziția', pct: 15, at: 90_000, started: 25_000, log: [{ message: 'Se preia site-ul', seconds: 8 }, { message: 'Materiale salvate', seconds: 75 }] }} fallback="Se pregătește..." />);
    expect(screen.getByText('AI scrie compoziția')).toBeTruthy();
    expect(screen.getByText('pas de 10 s · în total 1 min 15 s')).toBeTruthy();
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Materiale salvate1 min 15 s', 'Se preia site-ul8 s']);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByText('pas de 1 min 10 s · în total 2 min 15 s')).toBeTruthy();
  });
  it('works before any step is known', () => {
    render(<GenerationProgress progress={null} fallback="Se pregătește..." note="Poți închide pagina." />);
    expect(screen.getByText('Se pregătește...')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText('Poți închide pagina.')).toBeTruthy();
  });
});
