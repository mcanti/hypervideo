import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import styles from './Modal.module.css';

export default function Modal({ title, onClose, actions, wide = false, narrow = false, children }) {
  const dialog = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    return () => { document.body.style.overflow = overflow; previous?.focus?.(); };
  }, []);
  const onKeyDown = event => {
    if (event.key === 'Escape') { event.stopPropagation(); close.current(); }
    if (event.key !== 'Tab') return;
    const items = [...dialog.current.querySelectorAll('button, input, select, textarea, [tabindex="0"]')].filter(item => !item.disabled);
    const edge = event.shiftKey ? items[0] : items.at(-1);
    if (items.length && document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? items.at(-1) : items[0]).focus(); }
  };
  return createPortal(
    <div className={styles.overlay}>
      <div ref={dialog} className={`${styles.dialog} ${wide ? styles.wide : ''} ${narrow ? styles.narrow : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onKeyDown={onKeyDown}>
        <header className={styles.header}>
          <h2>{title}</h2>
          <div className={styles.actions}>{actions}<button type="button" className={styles.close} onClick={onClose} aria-label="Închide"><X size={18} /></button></div>
        </header>
        <div className={styles.body}>{children}</div>
      </div>
    </div>, document.body);
}
