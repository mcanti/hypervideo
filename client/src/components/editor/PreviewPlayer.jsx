import { useEffect, useRef, useState } from 'react';
import styles from './Editor.module.css';

const SWAP_TIMEOUT = 10000, SETTLE = 1200;

/**
 * The composition preview. A changed draft loads in a second, hidden player that
 * replaces the visible one when it is ready, so the picture does not blink.
 */
export default function PreviewPlayer({ source, applied, onPlayer }) {
  const key = source.srcdoc ?? source.src;
  const next = useRef(0);
  const [slots, setSlots] = useState(() => [{ id: 0, key, source, applied }]);
  const [activeId, setActiveId] = useState(0);
  const elements = useRef(new Map());
  const report = useRef(onPlayer);
  report.current = onPlayer;

  useEffect(() => {
    setSlots(current => {
      if (current.at(-1).key === key) return current;
      const visible = current.find(slot => slot.id === activeId) || current[0];
      return visible.key === key ? [visible] : [visible, { id: ++next.current, key, source, applied }];
    });
  }, [key]);

  const pending = slots.find(slot => slot.id !== activeId);
  useEffect(() => {
    if (!pending) return;
    const element = elements.current.get(pending.id);
    const swap = () => {
      elements.current.get(activeId)?.pause?.();
      setActiveId(pending.id);
      setSlots([pending]);
    };
    // The player shows its own loading cover for a moment after it is ready.
    let settle = null;
    const ready = () => { settle = setTimeout(swap, SETTLE); };
    element?.addEventListener('ready', ready, { once: true });
    const timer = setTimeout(swap, SWAP_TIMEOUT);
    return () => { clearTimeout(timer); clearTimeout(settle); element?.removeEventListener('ready', ready); };
  }, [pending?.id]);

  useEffect(() => { report.current(elements.current.get(activeId) || null); }, [activeId]);

  return slots.map(slot => <hyperframes-player key={slot.id} class={`${styles.player} ${slot.id === activeId ? '' : styles.waiting}`}
    ref={element => {
      if (!element) { elements.current.delete(slot.id); return; }
      // The styles this document was built with, for showing later changes on it.
      element.appliedStyles = slot.applied;
      elements.current.set(slot.id, element);
    }} {...slot.source} />);
}
