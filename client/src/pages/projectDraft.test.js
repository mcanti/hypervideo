import { describe, it, expect, vi, afterEach } from 'vitest';
import { scheduleDraft, flushDraft, readPendingDraft } from './projectDraft.js';

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('project draft persistence', () => {
  it('serializes saves so a slow older request cannot overwrite a newer draft', async () => {
    let resolveFirst;
    const fetcher = vi.fn().mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; })).mockResolvedValue({ok:true});
    vi.stubGlobal('fetch', fetcher);
    const notify = vi.fn();
    scheduleDraft('ordered-test', {brief:'older'}, notify);
    const first = flushDraft('ordered-test');
    await Promise.resolve(); await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
    scheduleDraft('ordered-test', {brief:'newer'}, notify);
    const second = flushDraft('ordered-test');
    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFirst({ok:true}); await first; await second;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).brief).toBe('newer');
    expect(notify).toHaveBeenLastCalledWith('Salvat');
  });
  it('retains a failed draft for retry and exposes the failure', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:true});
    vi.stubGlobal('fetch', fetcher);
    const notify = vi.fn(); scheduleDraft('retry-test',{brief:'important'},notify);
    await expect(flushDraft('retry-test')).rejects.toThrow('Salvarea a eșuat');
    expect(notify).toHaveBeenLastCalledWith('Salvarea a eșuat');
    await flushDraft('retry-test');
    expect(JSON.parse(fetcher.mock.calls[1][1].body).brief).toBe('important');
  });
  it('recovers an interrupted unsaved draft and removes it only after successful save', async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:true}));
    const draft={brief:'Nu pierde acest text',settings:{duration:20,custom:'kept'}};
    scheduleDraft('recovery-test',draft,vi.fn());
    expect(readPendingDraft('recovery-test')).toEqual(draft);
    await expect(flushDraft('recovery-test')).rejects.toThrow();
    expect(readPendingDraft('recovery-test')).toEqual(draft);
    await flushDraft('recovery-test');
    expect(readPendingDraft('recovery-test')).toBeNull();
  });
});
