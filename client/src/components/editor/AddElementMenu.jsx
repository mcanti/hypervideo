import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Circle, Diamond, Film, Heading1, Heading2, Hash, Image, LayoutPanelTop, List, Minus, Pilcrow, Plus, Quote, RectangleHorizontal, Square, SquareMousePointer, Star, Tag, Triangle } from 'lucide-react';
import styles from './Editor.module.css';

const EMOJI = ['⭐', '✅', '❌', '🚀', '🔥', '💡', '🎯', '❤️', '👉', '👍', '📱', '📅', '🏆', '⚡', '💬', '🔒'];
const GROUPS = [
  ['Text', [['heading', 'Titlu', Heading1], ['subheading', 'Subtitlu', Heading2], ['paragraph', 'Paragraf', Pilcrow], ['list', 'Listă', List], ['quote', 'Citat', Quote], ['stat', 'Cifră mare', Hash], ['badge', 'Etichetă', Tag], ['button', 'Buton', SquareMousePointer]]],
  ['Forme', [['rect', 'Dreptunghi', RectangleHorizontal], ['circle', 'Cerc', Circle], ['line', 'Linie', Minus], ['triangle', 'Triunghi', Triangle], ['diamond', 'Romb', Diamond], ['star', 'Stea', Star], ['arrow', 'Săgeată', ArrowRight]]],
  ['Structură', [['container', 'Container', Square], ['card', 'Card', LayoutPanelTop]]],
];

/** One button that opens everything that can be placed in a scene. */
export default function AddElementMenu({ assets, disabled, onAdd }) {
  const [open, setOpen] = useState(false);
  const [media, setMedia] = useState(false);
  const host = useRef(null);
  const [place, setPlace] = useState(null);
  const close = () => { setOpen(false); setMedia(false); };
  // Fixed to the window, so the narrow, scrolling column does not cut it off.
  const show = event => {
    const box = event.currentTarget.getBoundingClientRect();
    const top = box.bottom + 6;
    setPlace({ left: box.left, top, maxHeight: Math.max(220, window.innerHeight - top - 12) });
    setOpen(true);
  };
  const add = spec => { close(); onAdd(spec); };

  // A press elsewhere closes the menu.
  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!host.current?.contains(event.target)) close(); };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [open]);

  return <div ref={host} onKeyDown={event => { if (open && event.key === 'Escape') { event.stopPropagation(); close(); } }}>
    <button type="button" className={styles.addButton} disabled={disabled} aria-expanded={open} aria-haspopup="true" onClick={event => open ? close() : show(event)}><Plus size={15} /> Adaugă element</button>
    {open && <div className={styles.menu} style={place} role="group" aria-label="Elemente de adăugat">
      {media ? <>
        <button type="button" className={styles.back} onClick={() => setMedia(false)}>← Toate elementele</button>
        <ul className={styles.picker} aria-label="Materiale din proiect">
          {!assets.length && <li className={styles.hint}>Proiectul nu are imagini sau clipuri. Adaugă-le în „Materiale”.</li>}
          {assets.map(asset => <li key={asset.id}><button type="button" onClick={() => add({ kind: asset.kind, assetId: asset.id })}>
            {asset.kind === 'image' ? <img src={asset.url} alt="" /> : <Film size={18} />}<span>{asset.name}</span>
          </button></li>)}
        </ul>
      </> : <>
        {GROUPS.map(([group, entries]) => <section key={group}><h4>{group}</h4>
          <div className={styles.choices}>{entries.map(([kind, label, Icon]) => <button type="button" key={kind} onClick={() => add({ kind })}><Icon size={17} /><span>{label}</span></button>)}</div>
        </section>)}
        <section><h4>Pictograme</h4>
          <div className={styles.emoji}>{EMOJI.map(emoji => <button type="button" key={emoji} aria-label={`Pictogramă ${emoji}`} onClick={() => add({ kind: 'emoji', emoji })}>{emoji}</button>)}</div>
        </section>
        <section><h4>Din proiect</h4>
          <div className={styles.choices}><button type="button" onClick={() => setMedia(true)}><Image size={17} /><span>Imagine / video</span></button></div>
        </section>
      </>}
    </div>}
  </div>;
}
