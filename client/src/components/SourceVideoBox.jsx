import { useEffect, useState } from 'react';
import { Clapperboard } from 'lucide-react';
import styles from './SourceVideoBox.module.css';

/** Shown when the brief asks for a recap of a video: what will be used, and the choices for it. */
export default function SourceVideoBox({ source, form, onChange }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setInfo(null); setError('');
    if (!source.url) return;
    const controller = new AbortController();
    // Waits until a link being typed has settled.
    const timer = setTimeout(() => {
      fetch(`/api/video/source-info?url=${encodeURIComponent(source.url)}`, { signal: controller.signal }).then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        setInfo(body);
      }).catch(err => { if (err.name !== 'AbortError') setError(err.message || 'Titlul nu a putut fi citit.'); });
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [source.key]);

  const title = source.asset?.name || info?.title;
  return <section className={styles.box} aria-label="Video sursă">
    <header><Clapperboard size={16} /><div><strong>Video-sumar din {source.url ? 'YouTube' : 'videoclipul încărcat'}</strong>
      <span title={title}>{title || (error ? source.url : 'Se citește titlul…')}{info?.author ? ` · ${info.author}` : ''}</span></div></header>
    {error && <p role="alert">{error}</p>}
    <p>AI urmărește videoclipul, alege ideile principale și decupează secvențe scurte și cadre. Sursa este afișată pe ecran.</p>
    <label className={styles.rights}><input type="checkbox" checked={form.sourceRightsFor === source.key} onChange={event => onChange('sourceRightsFor', event.target.checked ? source.key : '')} />
      <span>Am dreptul să folosesc secvențe din acest video</span></label>
    <div className={styles.row}>
      <label><input type="checkbox" checked={form.summaryNarration} onChange={event => onChange('summaryNarration', event.target.checked)} /><span>Cu narațiune</span></label>
      <label><span>Durata sumarului (sec)</span><input type="number" min="30" max="120" step="5" value={form.summaryDuration}
        onChange={event => onChange('summaryDuration', event.target.value === '' ? '' : Number(event.target.value))}
        onBlur={() => onChange('summaryDuration', Math.min(120, Math.max(30, Number(form.summaryDuration) || 60)))} /></label>
    </div>
  </section>;
}
