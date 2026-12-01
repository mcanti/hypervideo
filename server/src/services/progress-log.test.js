import { describe, it, expect } from 'vitest';
import { nextProgress } from './progress-log.js';
import { describeCall } from './engine/trace.js';

describe('the progress of a job', () => {
  it('keeps what was done and how long each step took', () => {
    const queued = JSON.stringify({ step: 'queued', message: 'In queue...', pct: 0 });
    const first = nextProgress(queued, { step: 'a', message: 'Unu', pct: 5 }, 1000);
    expect(first).toEqual({ step: 'a', message: 'Unu', pct: 5, at: 1000, started: 1000, log: [] });
    const same = nextProgress(JSON.stringify(first), { step: 'a', message: 'Unu', pct: 7 }, 9000);
    expect(same).toMatchObject({ pct: 7, at: 1000, log: [] });
    const second = nextProgress(JSON.stringify(same), { step: 'b', message: 'Doi', pct: 20 }, 43_400);
    expect(second).toEqual({ step: 'b', message: 'Doi', pct: 20, at: 43_400, started: 1000, log: [{ message: 'Unu', seconds: 42 }] });
  });
  it('keeps only the latest steps and survives broken values', () => {
    let progress = nextProgress('{', { step: 's', message: '0', pct: 0 }, 0 + 1);
    for (let i = 1; i < 60; i++) progress = nextProgress(JSON.stringify(progress), { step: 's', message: String(i), pct: i }, i * 1000);
    expect(progress.log).toHaveLength(40);
    expect(progress.log.at(-1).message).toBe('58');
  });
  it('says in words what a tool call does', () => {
    expect(describeCall('search_materials', { name_starts_with: 'secretary' })).toBe('🗂️ Caut în Materiale nume care încep cu „secretary”');
    expect(describeCall('replace_text', { new_text: '<h1>Salut</h1>' })).toBe('✏️ Modific un fragment: „Salut”');
    expect(describeCall('replace_scene', { scene_id: 'scene-1' })).toBe('✏️ Rescriu scena scene-1');
    expect(describeCall('search_stock', { query: 'x' })).toBeNull();
    expect(describeCall('finish', {})).toBeNull();
  });
});
