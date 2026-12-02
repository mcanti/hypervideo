import { describe, it, expect } from 'vitest';
import { projectSlugs, projectPath, slugOfPath, findBySlug } from './projectSlug.js';

const projects = [
  { id: 'bbbbbbbb-2', name: 'Ghid Live', createdAt: '2026-02-01' },
  { id: 'aaaaaaaa-1', name: 'ghid.live', createdAt: '2026-01-01' },
  { id: 'cccccccc-3', name: 'Învățăm română (copy)', createdAt: '2026-03-01' },
  { id: 'dddddddd-4', name: '🎬', createdAt: '2026-04-01' },
];

describe('project addresses', () => {
  it('makes readable, unique slugs from names', () => {
    expect([...projectSlugs(projects)]).toEqual([['aaaaaaaa-1', 'ghid-live'], ['bbbbbbbb-2', 'ghid-live-bbbbbb'], ['cccccccc-3', 'invatam-romana-copy'], ['dddddddd-4', 'proiect']]);
    expect(projectPath(projects, 'aaaaaaaa-1')).toBe('/proiect/ghid-live');
    expect(projectPath(projects, 'missing')).toBe('/');
  });
  it('finds the project of an address, also after an older namesake is gone', () => {
    expect(slugOfPath('/proiect/Ghid-Live/')).toBe('ghid-live');
    expect(slugOfPath('/')).toBeNull();
    expect(findBySlug(projects, 'ghid-live').id).toBe('aaaaaaaa-1');
    expect(findBySlug(projects.filter(item => item.id !== 'aaaaaaaa-1'), 'ghid-live-bbbbbb').id).toBe('bbbbbbbb-2');
    expect(findBySlug(projects, 'altceva')).toBeNull();
  });
});
