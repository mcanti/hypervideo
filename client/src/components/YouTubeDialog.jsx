import { useEffect, useState } from 'react';
import Modal from './Modal.jsx';
import SourceOptions from './SourceOptions.jsx';
import { SOURCE_DEFAULTS, validInterval } from '../sourceVideo.js';
import styles from './SourceVideoBox.module.css';

/**
 * Adds a YouTube video to the materials (`url`), or changes the summary choices
 * of one already there (`asset`).
 */
export default function YouTubeDialog({ projectId, url, asset = null, onSaved, onClose }) {
  const [choices, setChoices] = useState(() => {
    const saved = asset?.youtube || {};
    return Object.fromEntries(Object.entries(SOURCE_DEFAULTS).map(([key, value]) => [key, saved[key] ?? value]));
  });
  const [info, setInfo] = useState(asset ? { title: asset.name, author: asset.youtube.author } : null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (asset) return;
    const controller = new AbortController();
    fetch(`/api/video/source-info?url=${encodeURIComponent(url)}`, { signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setInfo(body);
    }).catch(err => { if (err.name !== 'AbortError') setError(err.message || 'Titlul nu a putut fi citit.'); });
    return () => controller.abort();
  }, [url, asset?.id]);

  const valid = validInterval(choices.from, choices.to);
  const submit = async event => {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true); setError('');
    try {
      const settings = { ...choices, duration: Math.min(120, Math.max(30, Number(choices.duration) || 60)), from: choices.from.trim(), to: choices.to.trim() };
      const response = await fetch(asset ? `/api/projects/${projectId}/assets/${asset.id}` : `/api/projects/${projectId}/assets/youtube`, {
        method: asset ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(asset ? { youtube: settings } : { url, settings }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Videoclipul nu a putut fi salvat.');
      await onSaved(body);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return <Modal narrow title={asset ? 'Setările video-sumarului' : 'Video de pe YouTube'} onClose={onClose}>
    <form className={styles.form} onSubmit={submit}>
      <p className={styles.videoTitle}><strong>{info?.title || (error ? url : 'Se citește titlul…')}</strong>{info?.author ? <span>{info.author}</span> : null}</p>
      <SourceOptions value={choices} onChange={(key, value) => setChoices(current => ({ ...current, [key]: value }))} />
      {!choices.rights && <p>Fără această confirmare videoclipul nu poate fi rezumat.</p>}
      {error && <p role="alert">{error}</p>}
      <div className={styles.footer}>
        <button type="button" onClick={onClose}>Renunță</button>
        <button type="submit" disabled={!valid || busy || (!asset && !info)}>{busy ? 'Se salvează…' : asset ? 'Salvează' : 'Adaugă în materiale'}</button>
      </div>
    </form>
  </Modal>;
}
