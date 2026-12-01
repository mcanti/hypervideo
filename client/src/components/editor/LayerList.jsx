import { useState } from 'react';
import { Box, Film, Image, Layers, Shapes, Square, Type, Code2, Trash2, GripVertical } from 'lucide-react';
import AddElementMenu from './AddElementMenu.jsx';
import { materialOf } from './materials.js';
import styles from './Editor.module.css';

const ICONS = { scene: Layers, text: Type, image: Image, video: Film, canvas: Box, shape: Shapes, box: Square };

/** Whether `item` is `ancestorId` or lies somewhere inside it. */
const within = (byId, item, ancestorId) => { for (let node = item; node; node = byId.get(node.parentId)) if (node.id === ancestorId) return true; return false; };

/** What dropping `source` on a part of the row of `target` would do, if anything. */
export function dropPlace(items, sourceId, targetId, share) {
  const byId = new Map(items.map(item => [item.id, item]));
  const source = byId.get(sourceId), target = byId.get(targetId);
  if (!source?.movable || !target || within(byId, target, sourceId) || target.kind === 'video') return null;
  // Next to the scene background means outside the scene.
  if (target.kind === 'scene') return 'inside';
  if (!target.container) return share < 0.5 ? 'before' : 'after';
  return share < 0.3 ? 'before' : share > 0.7 ? 'after' : 'inside';
}

/** The same moves from the keyboard: reorder among siblings, or change the parent. */
export function keyMove(items, id, key) {
  const item = items.find(other => other.id === id);
  if (!item?.movable) return null;
  const siblings = items.filter(other => other.parentId === item.parentId && other.movable);
  const index = siblings.findIndex(other => other.id === id), previous = siblings[index - 1], next = siblings[index + 1];
  if (key === 'ArrowUp') return previous ? { targetId: previous.id, position: 'before' } : null;
  if (key === 'ArrowDown') return next ? { targetId: next.id, position: 'after' } : null;
  if (key === 'ArrowRight') return previous?.container ? { targetId: previous.id, position: 'inside' } : null;
  const parent = items.find(other => other.id === item.parentId);
  return key === 'ArrowLeft' && parent && parent.kind !== 'scene' ? { targetId: parent.id, position: 'after' } : null;
}

/** The elements of the selected scene, and what can be added to it. */
export default function SceneElements({ items, selectedId, sceneId, assets, canDeleteScene, onSelect, onAdd, onMove, onDeleteScene, onCode }) {
  const [dragged, setDragged] = useState(null);
  const [drop, setDrop] = useState(null);
  const finish = () => { setDragged(null); setDrop(null); };
  const placeOn = (event, item) => {
    const box = event.currentTarget.getBoundingClientRect();
    const position = dropPlace(items, dragged, item.id, box.height ? (event.clientY - box.top) / box.height : 0.5);
    return position && { targetId: item.id, position };
  };

  return <div className={styles.layers}>
    <AddElementMenu assets={assets} disabled={!sceneId} onAdd={onAdd} />
    <h3>Elementele scenei</h3>
    <p className={styles.hint}>Trage un element ca să-i schimbi ordinea sau containerul. Mai jos = mai în față.</p>
    <ul className={styles.tree} aria-label="Elementele scenei">
      {items.map(item => {
        const Icon = ICONS[item.kind] || Square;
        // Materials are known by their names, not by the files the composition holds.
        const label = materialOf(assets, item.src)?.name || item.label;
        return <li key={item.id}><button type="button" aria-pressed={item.id === selectedId} style={{ paddingLeft: 8 + item.depth * 14 }}
          className={drop?.targetId === item.id ? styles[`drop-${drop.position}`] : undefined} draggable={!!item.movable} data-dragged={dragged === item.id || undefined}
          title={item.movable ? 'Trage sau folosește Alt + săgeți' : undefined}
          onClick={() => onSelect(item.id)}
          onKeyDown={event => {
            if (!event.altKey || !event.key.startsWith('Arrow')) return;
            event.preventDefault(); event.stopPropagation();
            const move = keyMove(items, item.id, event.key);
            if (move) onMove(item.id, move.targetId, move.position);
          }}
          onDragStart={event => { event.dataTransfer.setData('text/plain', item.id); event.dataTransfer.effectAllowed = 'move'; setDragged(item.id); }}
          onDragOver={event => {
            if (!dragged) return;
            const next = placeOn(event, item);
            if (!next) { setDrop(null); return; }
            event.preventDefault();
            setDrop(current => current?.targetId === next.targetId && current.position === next.position ? current : next);
          }}
          onDrop={event => { event.preventDefault(); const next = dragged && placeOn(event, item); if (next) onMove(dragged, next.targetId, next.position); finish(); }}
          onDragEnd={finish}>
          <Icon size={13} /><span>{label}</span>{item.movable && <GripVertical size={12} className={styles.handleIcon} />}</button></li>;
      })}
    </ul>
    <div className={styles.sceneActions}>
      <button type="button" onClick={onCode}><Code2 size={13} /> Cod</button>
      <button type="button" className={styles.remove} disabled={!canDeleteScene} onClick={onDeleteScene}><Trash2 size={13} /> Șterge scena</button>
    </div>
  </div>;
}
