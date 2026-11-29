import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { RENDER_SIZES } from '../constants.js';
import styles from './RenderButton.module.css';

export const DEFAULT_OPTIONS = { quality: 'draft', fps: 30, scale: 1 };
const QUALITIES = [['draft', 'Rapidă (implicit)'], ['looks', 'Bună'], ['delivery', 'Maximă']];
const FPS = [[24, '24 — film'], [25, '25'], [30, '30 (implicit)'], [50, '50'], [60, '60 — mișcare fluidă']];
const STORAGE = 'www2video.renderOptions';

/** Whole multiples of the composition size that the renderer can produce. */
export const scalesFor = (width, height) => [1, ...[2, 3].filter(scale => RENDER_SIZES.includes(`${width * scale}x${height * scale}`))];

function remembered() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE));
    return {
      quality: QUALITIES.some(([value]) => value === saved?.quality) ? saved.quality : DEFAULT_OPTIONS.quality,
      fps: FPS.some(([value]) => value === saved?.fps) ? saved.fps : DEFAULT_OPTIONS.fps,
      scale: [1, 2, 3].includes(saved?.scale) ? saved.scale : DEFAULT_OPTIONS.scale,
    };
  } catch { return DEFAULT_OPTIONS; }
}

/** One click renders with the defaults; the arrow offers other options. */
export default function RenderButton({ children, size, busy, secondary = false, title, onRender }) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState(remembered);
  const host = useRef(null);
  const scales = scalesFor(size.width, size.height);
  const scale = scales.includes(options.scale) ? options.scale : 1;
  const set = (key, value) => setOptions(current => ({ ...current, [key]: value }));

  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!host.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);

  const renderWithOptions = () => {
    const chosen = { ...options, scale };
    try { localStorage.setItem(STORAGE, JSON.stringify(chosen)); } catch { /* only a convenience */ }
    setOpen(false);
    onRender(chosen);
  };
  // How much longer than the default: frames and pixels dominate the time.
  const slower = Math.round(options.fps / 30 * scale ** 2 * 10) / 10;

  return <div ref={host} className={`${styles.split} ${secondary ? styles.secondary : ''}`}>
    <button type="button" className={styles.main} disabled={busy} title={title || 'Calitate rapidă, 30 de cadre pe secundă'} onClick={() => onRender()}>{children}</button>
    <button type="button" className={styles.arrow} disabled={busy} aria-label="Opțiuni de randare" title="Opțiuni de randare" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={14} /></button>
    {open && <div className={styles.menu} role="dialog" aria-label="Opțiuni de randare">
      <label><span>Calitate</span>
        <select value={options.quality} onChange={event => set('quality', event.target.value)}>{QUALITIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      </label>
      <label><span>Cadre pe secundă</span>
        <select value={options.fps} onChange={event => set('fps', Number(event.target.value))}>{FPS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      </label>
      <label><span>Rezoluție MP4</span>
        <select value={scale} disabled={scales.length === 1} onChange={event => set('scale', Number(event.target.value))}>
          {scales.map(value => <option key={value} value={value}>{size.width * value}×{size.height * value}{value === 1 ? ' — ca în compoziție' : ` (${value}×)`}</option>)}
        </select>
      </label>
      <p>{slower > 1 ? `Randarea poate dura de până la ${slower} ori mai mult decât cea implicită.` : 'Calitatea mai bună mărește fișierul și timpul de randare.'}</p>
      <button type="button" className={styles.confirm} disabled={busy} onClick={renderWithOptions}>Randează cu aceste opțiuni</button>
    </div>}
  </div>;
}
