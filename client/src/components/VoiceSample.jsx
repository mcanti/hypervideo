import { useEffect, useRef, useState } from 'react';
import { Play, Square } from 'lucide-react';
import styles from './VoiceSample.module.css';

/** A short recording of every voice is shipped in client/public/voices. */
export const sampleUrl = voice => `/voices/${voice}.mp3`;

// Starting one sample stops the one already playing, wherever it is.
let stopOther = null;

/** A voice selector (the children) with a button that plays the chosen voice. */
export default function VoiceSample({ voice, children }) {
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const sound = useRef(null);
  const stop = () => { sound.current?.pause(); sound.current = null; setPlaying(false); };
  // Choosing another voice, or closing the panel, ends the sample.
  useEffect(() => { setFailed(false); return stop; }, [voice]);

  const toggle = () => {
    if (playing) { stop(); return; }
    stopOther?.();
    const audio = new Audio(sampleUrl(voice));
    sound.current = audio; stopOther = stop;
    const fail = () => { if (sound.current === audio) { stop(); setFailed(true); } };
    audio.onended = () => { if (sound.current === audio) stop(); };
    audio.onerror = fail;
    setFailed(false); setPlaying(true);
    audio.play()?.catch(fail);
  };
  const label = playing ? `Oprește mostra vocii ${voice}` : `Ascultă vocea ${voice}`;

  return <div className={styles.field}>
    <div className={styles.row}>
      {children}
      <button type="button" className={`${styles.play} ${playing ? styles.playing : ''}`} onClick={toggle} aria-label={label} title={label}>
        {playing ? <Square size={14} /> : <Play size={15} />}
      </button>
    </div>
    {failed && <small role="alert" className={styles.error}>Mostra vocii {voice} nu poate fi redată.</small>}
  </div>;
}
