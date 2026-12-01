import { useEffect, useState } from 'react';
import { Check, Loader } from 'lucide-react';
import styles from './PreviewStage.module.css';

const SHOWN = 12;
const span = seconds => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  return now;
}

/** A running job: the current step and how long it takes, then the steps done. */
export default function GenerationProgress({ progress, fallback, note }) {
  const now = useNow();
  const { message, pct = 0, at, started, log = [] } = progress || {};
  const since = time => Math.max(0, Math.round((now - time) / 1000));
  const done = log.slice(-SHOWN);
  return <div className={styles.placeholder} role="status">
    <Loader size={32} className={styles.spin} />
    <p className={styles.current}>{message || fallback}</p>
    {at && <small>pas de {span(since(at))} · în total {span(since(started || at))}</small>}
    <progress max="100" value={pct} aria-label="Progres" />
    {note && <small>{note}</small>}
    {done.length > 0 && <ol className={styles.log} aria-label="Pași terminați" reversed>
      {[...done].reverse().map((step, index) => <li key={`${done.length - index}-${step.message}`}><Check size={13} aria-hidden="true" /><span>{step.message}</span>{step.seconds > 0 && <small>{span(step.seconds)}</small>}</li>)}
    </ol>}
  </div>;
}
