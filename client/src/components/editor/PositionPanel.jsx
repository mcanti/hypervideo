import { useEffect, useState } from 'react';
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, BringToFront, Move, Rows3, RotateCcw, SendToBack } from 'lucide-react';
import { frameSize, metricsOf, placementFor } from './previewDom.js';
import { alignedPosition, pair, parsePair, round } from './geometry.js';
import NumberField from './NumberField.jsx';
import fields from '../SceneEditor.module.css';
import styles from './Editor.module.css';

const ALIGN = [['x', 'start', 'La stânga', AlignStartVertical], ['x', 'middle', 'Centru pe orizontală', AlignCenterVertical], ['x', 'end', 'La dreapta', AlignEndVertical],
  ['y', 'start', 'Sus', AlignStartHorizontal], ['y', 'middle', 'Centru pe verticală', AlignCenterHorizontal], ['y', 'end', 'Jos', AlignEndHorizontal]];

/** Where an element is in the frame, in the frame's own pixels, and ways to change it. */
export default function PositionPanel({ element, player, own, zIndex, position, onStyle }) {
  const [measured, setMeasured] = useState(null);
  // The picture is the source of truth: it includes the layout and the animations.
  useEffect(() => {
    const read = () => setMeasured(current => {
      const metrics = metricsOf(player, element.id), frame = frameSize(player);
      const next = metrics && frame ? { ...metrics, frame } : null;
      return JSON.stringify(next) === JSON.stringify(current) ? current : next;
    });
    read();
    const timer = setInterval(read, 200);
    return () => clearInterval(timer);
  }, [player, element.id]);

  const [tx, ty] = parsePair(own.translate);
  const rect = measured?.rect, scale = measured?.parentScale || 1;
  // Measured again at the moment of the change, as the picture may be ahead of the last reading.
  const current = () => metricsOf(player, element.id) || measured;
  const moveTo = (x, y) => { const now = current(); onStyle({ translate: pair(tx + (x - now.rect.x) / scale, ty + (y - now.rect.y) / scale) }); };
  const resize = (property, value) => {
    const now = current(), size = property === 'width' ? 'width' : 'height';
    onStyle({ [property]: `${round(now[size] + (value - now.rect[size]) / now.scale)}px`, [`max-${property}`]: 'none', 'box-sizing': 'border-box', 'flex-shrink': '0', ...(now.inline ? { display: 'inline-block' } : {}) });
  };
  const number = value => rect ? Math.round(value) : '';
  const free = (measured?.position || position) === 'absolute';
  // Ordering needs a positioned element; relative keeps it where it is.
  const inFlow = position === 'static' ? { position: 'relative' } : {};

  return <>
    {!rect && <p className={fields.note}>Elementul nu se vede în acest moment. Mută cursorul pe timeline până apare.</p>}
    <div className={styles.pair}>
      <NumberField label="X (de la stânga)" value={number(rect?.x)} disabled={!rect} onValue={next => moveTo(Number(next), rect.y)} />
      <NumberField label="Y (de sus)" value={number(rect?.y)} disabled={!rect} onValue={next => moveTo(rect.x, Number(next))} />
    </div>
    <div className={styles.pair}>
      <NumberField label="Lățime" min={1} value={number(rect?.width)} disabled={!rect} onValue={next => resize('width', Number(next))} />
      <NumberField label="Înălțime" min={1} value={number(rect?.height)} disabled={!rect} onValue={next => resize('height', Number(next))} />
    </div>
    {measured && <p className={fields.muted}>Cadrul are {measured.frame.width} × {measured.frame.height} px. Trage elementul pe imagine; săgețile îl mută cu 1 px, cu Shift cu 10.</p>}

    <span className={styles.caption}>Aliniază în cadru</span>
    <div className={styles.toolbar} role="group" aria-label="Aliniază în cadru">
      {ALIGN.map(([axis, side, label, Icon]) => <button type="button" key={label} aria-label={label} title={label} disabled={!rect}
        onClick={() => { const now = current().rect, next = alignedPosition(now, measured.frame, axis, side); moveTo(axis === 'x' ? next : now.x, axis === 'y' ? next : now.y); }}><Icon size={15} /></button>)}
    </div>

    <div className={styles.pair}>
      <NumberField label="Scară (%)" min={5} max={900} step={5} value={own.scale ? Math.round(Number(own.scale) * 100) : 100} onValue={next => onStyle({ scale: String(Math.round(Number(next)) / 100) })} />
      <NumberField label="Rotire (grade)" min={-360} max={360} step={5} unit="deg" value={parseFloat(own.rotate) || 0} onValue={rotate => onStyle({ rotate })} />
    </div>

    <span className={styles.caption}>{free ? 'Element liber: stă unde îl pui, indiferent de celelalte.' : 'Element în aranjament: containerul îl așază, iar mutarea îl decalează față de locul lui.'}</span>
    <div className={styles.toolbar} role="group" aria-label="Așezare">
      {free
        ? <button type="button" onClick={() => onStyle({ position: 'static', left: null, top: null, right: null, bottom: null, margin: null, width: null, height: null, translate: '0px 0px' })}><Rows3 size={14} /> Aranjează în container</button>
        : <button type="button" disabled={!rect} onClick={() => { const styles_ = placementFor(player, element.id); if (styles_) onStyle(styles_); }}><Move size={14} /> Fă-l liber</button>}
      <button type="button" disabled={!tx && !ty} onClick={() => onStyle({ translate: '0px 0px' })}><RotateCcw size={14} /> Anulează decalarea</button>
    </div>
    <div className={styles.toolbar} role="group" aria-label="Ordine">
      <button type="button" onClick={() => onStyle({ 'z-index': String(Math.min(9999, zIndex + 10)), ...inFlow })}><BringToFront size={14} /> Mai în față</button>
      <button type="button" onClick={() => onStyle({ 'z-index': String(Math.max(-999, zIndex - 10)), ...inFlow })}><SendToBack size={14} /> Mai în spate</button>
    </div>
  </>;
}
