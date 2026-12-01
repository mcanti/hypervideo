import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import AiReport from './AiReport.jsx';

describe('what the AI did', () => {
  it('shows time, cost, the chosen materials and the steps', () => {
    render(<AiReport seconds={95} tokens={{ calls: 3, total: 47339, input: 40961, output: 1988, thoughts: 4390, models: { 'gemini-3.5-flash': 47339 } }} summary="Am schimbat scena 2."
      materials={[{ name: 'oras', origin: 'Pexels', reason: 'fundal' }]}
      steps={[{ tool: 'search_stock', args: '{"type":"image","query":"city"}' }, { tool: 'replace_scene', args: '{"scene_id":"scene-1","html":"<sec…' }]} />);
    expect(screen.getByText(/1 min 35 s · 47\.339 tokeni Gemini/)).toBeTruthy();
    expect(screen.getByText('Am schimbat scena 2.')).toBeTruthy();
    expect(screen.getByText('Pexels · fundal')).toBeTruthy();
    expect(screen.getByText('· city')).toBeTruthy();
    expect(screen.getByText('· scene-1')).toBeTruthy();
    expect(screen.getByText(/3 apeluri/).textContent).toContain('gemini-3.5-flash');
  });
});
