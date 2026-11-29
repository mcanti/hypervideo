import { useEffect, useRef, useState } from 'react';
import { elementAt, outlineOf } from './previewDom.js';
import styles from './Editor.module.css';

/** Click on the picture to select an element; the selected one is outlined. */
export default function StageOverlay({ player, selectedId, onSelect }) {
  const host = useRef(null);
  const [box, setBox] = useState(null);

  // The outline follows animations and preview reloads.
  useEffect(() => {
    if (!selectedId) { setBox(null); return; }
    const update = () => setBox(current => {
      const next = outlineOf(player, selectedId, host.current);
      return JSON.stringify(next) === JSON.stringify(current) ? current : next;
    });
    update();
    const timer = setInterval(update, 150);
    return () => clearInterval(timer);
  }, [player, selectedId]);

  return <div ref={host} className={styles.overlay} data-testid="stage-overlay" title="Click pentru a selecta un element"
    onClick={event => { const id = elementAt(player, event.clientX, event.clientY); if (id) onSelect(id); }}>
    {box && <div className={styles.outline} style={box} />}
  </div>;
}
