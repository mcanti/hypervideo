import { useEffect, useState } from 'react';
import { Mic } from 'lucide-react';
import styles from './ScriptSummary.module.css';

/** What the opened version will say, line by line. */
export default function ScriptSummary({ videoId, onEdit }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/scenes/${videoId}`, { signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Scriptul nu a putut fi încărcat.');
      setData(body);
    }).catch(err => { if (err.name !== 'AbortError') setError(err.message); });
    return () => controller.abort();
  }, [videoId]);

  const script = data?.script;
  return (
    <section className={styles.panel} aria-label="Script de narare">
      <div className={styles.header}><h3>Textul rostit</h3><button type="button" onClick={onEdit}><Mic size={14} /> Editează în timeline</button></div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!data && !error && <p className={styles.muted}>Se încarcă…</p>}
      {script && <>
        <p className={styles.muted}>Voce {script.voice}{script.style ? ` · ${script.style}` : ''}</p>
        <ol className={styles.lines}>{script.segments.map(line => <li key={line.id}><p>{line.text}</p>{(line.voice || line.direction) && <small>{[line.voice && `Voce ${line.voice}`, line.direction].filter(Boolean).join(' · ')}</small>}</li>)}</ol>
      </>}
      {data && !script && (data.narrationText
        ? <><p className={styles.warning}>Versiune mai veche: textul de mai jos poate amesteca indicații cu replici. Deschide editorul și alege „Script din textul actual”.</p><p className={styles.legacy}>{data.narrationText}</p></>
        : <p className={styles.muted}>Versiunea nu are narațiune. Poți adăuga una din editor.</p>)}
    </section>
  );
}
