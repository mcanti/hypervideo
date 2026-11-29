import { useEffect, useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';
import styles from './FileDropZone.module.css';

const carriesFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files');

/**
 * Files can be dropped anywhere on the wrapped area, or picked by clicking the
 * box. Drops that miss are swallowed, so the browser does not open the file and
 * leave the application.
 */
export default function FileDropZone({ onFiles, accept, disabled = false, status = '', hint, className = '', header, children }) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);

  useEffect(() => {
    const guard = event => {
      if (!carriesFiles(event) || event.target?.type === 'file') return;
      if (event.type === 'dragover' && !event.defaultPrevented) event.dataTransfer.dropEffect = 'none';
      event.preventDefault();
    };
    window.addEventListener('dragover', guard);
    window.addEventListener('drop', guard);
    return () => { window.removeEventListener('dragover', guard); window.removeEventListener('drop', guard); };
  }, []);

  const reset = () => { depth.current = 0; setOver(false); };
  // Enter and leave also fire for every child element, hence the depth counter.
  const handlers = {
    onDragEnter: event => { if (!carriesFiles(event)) return; event.preventDefault(); depth.current += 1; setOver(true); },
    onDragOver: event => { if (!carriesFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'; },
    onDragLeave: event => { if (!carriesFiles(event)) return; depth.current -= 1; if (depth.current <= 0) reset(); },
    onDrop: event => {
      if (!carriesFiles(event)) return;
      event.preventDefault(); reset();
      const files = Array.from(event.dataTransfer.files || []);
      if (!disabled && files.length) onFiles(files);
    },
  };

  return (
    <div className={`${styles.area} ${over && !disabled ? styles.over : ''} ${className}`} {...handlers}>
      {header}
      <label className={`${styles.box} ${disabled ? styles.disabled : ''}`}>
        <UploadCloud size={26} />
        <strong>{status || (over ? 'Eliberează pentru a încărca' : 'Trage fișierele aici')}</strong>
        <span>{hint}</span>
        <input type="file" multiple accept={accept} disabled={disabled} aria-label="Alege fișiere"
          onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) onFiles(files); }} />
      </label>
      {children}
    </div>
  );
}
