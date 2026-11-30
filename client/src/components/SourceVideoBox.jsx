import { Clapperboard, Settings } from 'lucide-react';
import SourceOptions from './SourceOptions.jsx';
import { describeSource } from '../sourceVideo.js';
import styles from './SourceVideoBox.module.css';

// Where each choice for an uploaded clip is kept in the brief's form.
const FORM_KEYS = { narration: 'summaryNarration', duration: 'summaryDuration', from: 'sourceFrom', to: 'sourceTo', frames: 'sourceFrames' };

/**
 * Shown when the brief asks for a recap of a video. A YouTube material keeps its
 * own choices; those for an uploaded clip are made here.
 */
export default function SourceVideoBox({ source, form, onChange, onEdit }) {
  const { link, asset } = source;
  const title = (link || asset).name;
  const change = (key, value) => key === 'rights' ? onChange('sourceDeclinedFor', value ? '' : source.key) : onChange(FORM_KEYS[key], value);

  return <section className={styles.box} aria-label="Video sursă">
    <header><Clapperboard size={16} /><div><strong>Video-sumar din {link ? 'YouTube' : 'videoclipul încărcat'}</strong>
      <span title={title}>{title}{link?.youtube.author ? ` · ${link.youtube.author}` : ''}</span></div></header>
    <p>Videoclipul este prelucrat aici: cadrele sunt alese și sunetul e transcris local. AI primește doar cadre și transcript, apoi se decupează secvențe scurte. Sursa este afișată pe ecran.</p>
    {link ? <div className={styles.row}>
      <span>{describeSource(link.youtube)}</span>
      <button type="button" onClick={onEdit}><Settings size={13} /> Setări video</button>
    </div> : <SourceOptions onChange={change} value={{ rights: form.sourceDeclinedFor !== source.key, ...Object.fromEntries(Object.entries(FORM_KEYS).map(([key, name]) => [key, form[name]])) }} />}
  </section>;
}
