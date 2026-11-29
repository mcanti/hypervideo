import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useVideoStatus } from './useVideoStatus.js';

class FakeSource {
  static CLOSED = 2;
  static instances = [];
  constructor(url) { this.url = url; this.readyState = 0; this.listeners = {}; FakeSource.instances.push(this); }
  addEventListener(name, handler) { this.listeners[name] = handler; }
  close() { this.readyState = FakeSource.CLOSED; }
  push(data) { act(() => this.onmessage({ data: JSON.stringify(data) })); }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); FakeSource.instances = []; });

describe('useVideoStatus', () => {
  it('follows a job, closes when it finishes and listens again on request', () => {
    vi.stubGlobal('EventSource', FakeSource);
    const { result } = renderHook(() => useVideoStatus('v1'));
    const first = FakeSource.instances[0];
    expect(first.url).toBe('/api/video/v1/events');
    first.push({ videoId: 'v1', status: 'generating' });
    expect(result.current[0].status).toBe('generating');
    expect(first.readyState).not.toBe(FakeSource.CLOSED);
    first.push({ videoId: 'v1', status: 'composition_ready' });
    expect(first.readyState).toBe(FakeSource.CLOSED);
    act(() => result.current[1]());
    expect(FakeSource.instances).toHaveLength(2);
  });
  it('reconnects after the server rejects the stream', () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeSource);
    const { unmount } = renderHook(() => useVideoStatus('v1'));
    const first = FakeSource.instances[0];
    first.close(); first.onerror();
    act(() => vi.advanceTimersByTime(3000));
    expect(FakeSource.instances).toHaveLength(2);
    unmount();
    expect(FakeSource.instances[1].readyState).toBe(FakeSource.CLOSED);
  });
});
