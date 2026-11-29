import { useCallback, useEffect, useState } from 'react';

const IN_PROGRESS = new Set(['generating', 'rendering']);
const RETRY_MS = 3000;

/**
 * Live status pushed by the server (Server-Sent Events). The stream stays open
 * only while a job runs; call `resubscribe` after starting a new one.
 */
export function useVideoStatus(videoId) {
  const [status, setStatus] = useState(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!videoId || typeof EventSource === 'undefined') return;
    let source, retry, closed = false;
    const connect = () => {
      source = new EventSource(`/api/video/${videoId}/events`);
      source.onmessage = event => {
        const data = JSON.parse(event.data);
        setStatus(data);
        if (!IN_PROGRESS.has(data.status)) source.close();
      };
      source.addEventListener('gone', () => {
        source.close();
        setStatus({ videoId, status: 'failed', error: 'Videoclipul nu mai există.' });
      });
      // The browser reconnects by itself unless the server answered with an error.
      source.onerror = () => {
        if (!closed && source.readyState === EventSource.CLOSED) retry = setTimeout(connect, RETRY_MS);
      };
    };
    connect();
    return () => { closed = true; clearTimeout(retry); source.close(); };
  }, [videoId, revision]);

  const resubscribe = useCallback(() => setRevision(value => value + 1), []);
  return [status?.videoId === videoId ? status : null, resubscribe];
}
