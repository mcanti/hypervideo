import { isTime, validInterval } from '../sourceVideo.js';
import styles from './SourceVideoBox.module.css';

// Frame limits and their rough cost in Gemini tokens, without the transcript.
const FRAME_CHOICES = [[40, 11], [70, 19], [100, 27]];

/** The choices for summarising a video: `{rights, narration, duration, from, to, frames}`. */
export default function SourceOptions({ value, onChange }) {
  const { rights, narration, duration, from, to, frames } = value;
  return <>
    <label className={styles.rights}><input type="checkbox" checked={rights} onChange={event => onChange('rights', event.target.checked)} />
      <span>Am dreptul să folosesc secvențe din acest video</span></label>
    <div className={styles.row}>
      <label><input type="checkbox" checked={narration} onChange={event => onChange('narration', event.target.checked)} /><span>Cu narațiune</span></label>
      <label><span>Durata sumarului (sec)</span><input type="number" min="30" max="120" step="5" value={duration}
        onChange={event => onChange('duration', event.target.value === '' ? '' : Number(event.target.value))}
        onBlur={() => onChange('duration', Math.min(120, Math.max(30, Number(duration) || 60)))} /></label>
    </div>
    <fieldset className={styles.analysis}>
      <legend>Ce se analizează</legend>
      <div className={styles.row}>
        {[['from', 'De la', from, '00:00'], ['to', 'Până la', to, 'final']].map(([key, label, text, placeholder]) => <label key={key}><span>{label}</span>
          <input type="text" inputMode="numeric" placeholder={placeholder} value={text} aria-invalid={!isTime(text) || (key === 'to' && isTime(from) && !validInterval(from, text))} onChange={event => onChange(key, event.target.value)} /></label>)}
        <label><span>Cadre pentru AI</span>
          <select value={frames} onChange={event => onChange('frames', Number(event.target.value))}>
            {FRAME_CHOICES.map(([count, tokens]) => <option key={count} value={count}>{count} (≈{tokens} mii tokeni)</option>)}
          </select></label>
      </div>
      <p>Gol = tot videoclipul (cel mult 60 de minute odată). La videoclipuri lungi alege un interval, ca mm:ss; se descarcă doar acela.</p>
    </fieldset>
  </>;
}
