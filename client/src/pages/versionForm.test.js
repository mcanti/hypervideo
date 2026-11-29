import { describe, it, expect } from 'vitest';
import { versionForm, sameForm, initialState } from './versionForm.js';

const old = { id: 'v1', videoId: 'a', prompt: 'Vechi', settings: { duration: 10, brandColors: ['#112233'], audioPrompt: 'Salut' } };
const newest = { id: 'v2', videoId: 'b', prompt: 'Nou', settings: { duration: 20 } };

describe('version forms', () => {
  it('reads a version including settings saved in the older shape', () => {
    expect(versionForm(old)).toMatchObject({ brief: 'Vechi', duration: 10, brandColor: '#112233', useAudio: true, audioPrompt: 'Salut' });
  });
  it('ignores surrounding spaces and numeric strings', () => {
    expect(sameForm(versionForm(newest), { ...versionForm(newest), brief: ' Nou ', duration: '20' })).toBe(true);
    expect(sameForm(versionForm(newest), { ...versionForm(newest), width: 720 })).toBe(false);
  });
  it('opens the newest version unless an older one has unsent edits', () => {
    const clean = { brief: 'Vechi', settings: { ...versionForm(old), draftVersionId: 'v1' } };
    expect(initialState(clean, [newest, old])).toMatchObject({ base: { id: 'v2' }, form: { brief: 'Nou' } });
    const edited = { brief: 'Vechi, modificat', settings: { ...clean.settings, draftDirty: true } };
    expect(initialState(edited, [newest, old])).toMatchObject({ base: { id: 'v1' }, form: { brief: 'Vechi, modificat' } });
    // A copy saved before the job finished writing the brief is not an edit.
    const stale = { brief: 'Brief provizoriu', settings: { ...clean.settings, draftVersionId: 'v2', draftDirty: false } };
    expect(initialState(stale, [newest, old])).toMatchObject({ base: { id: 'v2' }, form: { brief: 'Nou' } });
    expect(initialState({ brief: '', settings: {} }, [])).toMatchObject({ base: null, form: { brief: '' } });
  });
});
