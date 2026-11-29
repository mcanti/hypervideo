import { useEffect, useState } from 'react';
import { Clapperboard } from 'lucide-react';
import styles from './SourceVideoBox.module.css';

// Frame limits and their rough cost in Gemini tokens, without the transcript.
const FRAME_CHOICES = [[40, 11], [70, 19], [100, 27]];
const isTime = value => !value.trim() || /^\s*((\d+:)?\d{1,3}:[0-5]?\d|\d+)\s*$/.test(value);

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
    <p>Videoclipul este prelucrat aici: cadrele sunt alese și sunetul e transcris local. AI primește doar cadre și transcript, apoi se decupează secvențe scurte. Sursa este afișată pe ecran.</p>
    <label className={styles.rights}><input type="checkbox" checked={form.sourceRightsFor === source.key} onChange={event => onChange('sourceRightsFor', event.target.checked ? source.key : '')} />
      <span>Am dreptul să folosesc secvențe din acest video</span></label>
    <div className={styles.row}>
      <label><input type="checkbox" checked={form.summaryNarration} onChange={event => onChange('summaryNarration', event.target.checked)} /><span>Cu narațiune</span></label>
      <label><span>Durata sumarului (sec)</span><input type="number" min="30" max="120" step="5" value={form.summaryDuration}
        onChange={event => onChange('summaryDuration', event.target.value === '' ? '' : Number(event.target.value))}
        onBlur={() => onChange('summaryDuration', Math.min(120, Math.max(30, Number(form.summaryDuration) || 60)))} /></label>
    </div>
    <fieldset className={styles.analysis}>
      <legend>Ce se analizează</legend>
      <div className={styles.row}>
        {[['sourceFrom', 'De la', '00:00'], ['sourceTo', 'Până la', 'final']].map(([key, label, placeholder]) => <label key={key}><span>{label}</span>
          <input type="text" inputMode="numeric" placeholder={placeholder} value={form[key]} aria-invalid={!isTime(form[key])} onChange={event => onChange(key, event.target.value)} /></label>)}
        <label><span>Cadre pentru AI</span>
          <select value={form.sourceFrames} onChange={event => onChange('sourceFrames', Number(event.target.value))}>
            {FRAME_CHOICES.map(([count, tokens]) => <option key={count} value={count}>{count} (≈{tokens} mii tokeni)</option>)}
          </select></label>
      </div>
      <p>Gol = tot videoclipul (cel mult 60 de minute odată). La videoclipuri lungi alege un interval, ca mm:ss; se descarcă doar acela.</p>
    </fieldset>
  </section>;
}
