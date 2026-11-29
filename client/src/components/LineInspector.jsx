import { Loader, Play, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { GEMINI_VOICES } from '../constants.js';
import styles from './SceneEditor.module.css';

const DELIVERY = ['cald', 'entuziast', 'calm', 'serios', 'încrezător', 'mai rar', 'mai rapid', 'șoptit'];
const SOUNDS = [['<short pause>', 'pauză scurtă'], ['<breath>', 'respirație'], ['<sigh>', 'oftat'], ['<laugh>', 'râs']];

/** One narration line: exactly what is said, and how. */
export default function LineInspector({ script, item, position, count, sceneNumber, busy, onChange, onVoice, onListen, onRetake, onDelete }) {
  const { line, fresh } = item;
  const addDelivery = word => {
    const parts = line.direction.split(',').map(part => part.trim()).filter(Boolean);
    onChange({ direction: (parts.includes(word) ? parts.filter(part => part !== word) : [...parts, word]).join(', ') });
  };
  return <>
    <div className={styles.inspectorHeader}><strong>Replica {position} din {count}</strong>{sceneNumber > 0 && <span className={styles.muted}>Scena {sceneNumber}</span>}</div>
    <label className={styles.field}><span>Ce spune (cuvânt cu cuvânt)</span>
      <textarea rows={4} maxLength={2000} value={line.text} placeholder="Textul care va fi rostit" onChange={event => onChange({ text: event.target.value })} />
    </label>
    <div className={styles.chips} role="group" aria-label="Sunete în text">
      {SOUNDS.map(([tag, label]) => <button type="button" key={tag} onClick={() => onChange({ text: `${line.text.trimEnd()} ${tag} ` })}>+ {label}</button>)}
    </div>
    <label className={styles.field}><span>Cum spune această replică</span>
      <input value={line.direction} maxLength={300} placeholder="ex. entuziast, apăsat pe numele site-ului" onChange={event => onChange({ direction: event.target.value })} />
    </label>
    <div className={styles.chips} role="group" aria-label="Mod de rostire">
      {DELIVERY.map(word => <button type="button" key={word} aria-pressed={line.direction.split(',').some(part => part.trim() === word)} onClick={() => addDelivery(word)}>{word}</button>)}
    </div>
    <label className={styles.field}><span>Începe la (secunde de la începutul scenei)</span>
      <input type="number" step="0.1" value={line.offset} onChange={event => onChange({ offset: Number(event.target.value) || 0 })} />
    </label>
    <button type="button" className={styles.primary} disabled={busy || !line.text.trim()} onClick={onListen}>
      {busy ? <><Loader size={14} className={styles.spin} /> Se generează vocea…</> : fresh ? <><Play size={14} /> Ascultă</> : <><Sparkles size={14} /> Generează și ascultă</>}
    </button>
    {fresh && <button type="button" className={styles.button} disabled={busy} onClick={onRetake} title="Generează din nou aceleași cuvinte"><RefreshCw size={14} /> Altă dublă</button>}
    <p className={styles.muted}>{fresh ? `Audio la zi: ${line.duration.toFixed(1)}s.` : `Audio negenerat pentru textul actual (durată estimată ${item.duration.toFixed(1)}s). Se generează și la salvare.`}</p>
    {item.overflow > 0.05 && <p className={styles.note}>Replica depășește scena cu {item.overflow.toFixed(1)}s.</p>}
    <button type="button" className={styles.danger} onClick={onDelete}><Trash2 size={14} /> Șterge replica</button>

    <h3>Vocea întregii narațiuni</h3>
    <label className={styles.field}><span>Voce</span>
      <select value={script.voice} onChange={event => onVoice({ voice: event.target.value })}>{GEMINI_VOICES.map(voice => <option key={voice.name} value={voice.name}>{voice.name} — {voice.label}</option>)}</select>
    </label>
    <label className={styles.field}><span>Cum sună în general</span>
      <textarea rows={2} maxLength={600} value={script.style} placeholder="ex. voce caldă și profesionistă, ritm moderat" onChange={event => onVoice({ style: event.target.value })} />
    </label>
  </>;
}
