import { useState } from 'react';
import { Box, Film, Image, Layers, Shapes, Square, Type, Code2, Trash2, Circle } from 'lucide-react';
import styles from './Editor.module.css';

const ICONS = { scene: Layers, text: Type, image: Image, video: Film, canvas: Box, shape: Shapes, box: Square };

/** The elements of the selected scene, and what can be added to it. */
export default function SceneElements({ items, selectedId, sceneId, assets, canDeleteScene, onSelect, onAdd, onDeleteScene, onCode }) {
  const [picking, setPicking] = useState(false);
  return <div className={styles.layers}>
    <div className={styles.addBar} role="group" aria-label="Adaugă în scenă">
      <button type="button" disabled={!sceneId} onClick={() => onAdd({ kind: 'text' })}><Type size={13} /> Text</button>
      <button type="button" disabled={!sceneId} onClick={() => onAdd({ kind: 'shape', shape: 'rect' })}><Square size={13} /> Dreptunghi</button>
      <button type="button" disabled={!sceneId} onClick={() => onAdd({ kind: 'shape', shape: 'circle' })}><Circle size={13} /> Cerc</button>
      <button type="button" disabled={!sceneId} aria-expanded={picking} onClick={() => setPicking(!picking)}><Image size={13} /> Imagine / video</button>
    </div>
    {picking && <ul className={styles.picker} aria-label="Materiale din proiect">
      {!assets.length && <li className={styles.hint}>Proiectul nu are imagini sau clipuri. Adaugă-le în „Materiale”.</li>}
      {assets.map(asset => <li key={asset.id}><button type="button" onClick={() => { setPicking(false); onAdd({ kind: asset.kind, assetId: asset.id }); }}>
        {asset.kind === 'image' ? <img src={asset.url} alt="" /> : <Film size={18} />}<span>{asset.name}</span>
      </button></li>)}
    </ul>}
    <h3>Elementele scenei</h3>
    <ul className={styles.tree} aria-label="Elementele scenei">
      {items.map(item => {
        const Icon = ICONS[item.kind] || Square;
        return <li key={item.id}><button type="button" aria-pressed={item.id === selectedId} style={{ paddingLeft: 8 + item.depth * 12 }} onClick={() => onSelect(item.id)}>
          <Icon size={13} /><span>{item.label}</span></button></li>;
      })}
    </ul>
    <div className={styles.sceneActions}>
      <button type="button" onClick={onCode}><Code2 size={13} /> Cod</button>
      <button type="button" className={styles.remove} disabled={!canDeleteScene} onClick={onDeleteScene}><Trash2 size={13} /> Șterge scena</button>
    </div>
  </div>;
}
