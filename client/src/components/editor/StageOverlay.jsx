import { useEffect, useRef, useState } from 'react';
import { elementsAt, metricsOf, neighbourRects, outlineOf, viewportOf } from './previewDom.js';
import { anchorShift, pair, parsePair, resizeRect, round, snap, snapLines } from './geometry.js';
import styles from './Editor.module.css';

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const HANDLE_NAMES = { nw: 'sus stânga', n: 'sus', ne: 'sus dreapta', e: 'dreapta', se: 'jos dreapta', s: 'jos', sw: 'jos stânga', w: 'stânga' };
const DRAG_START = 4, SNAP_DISTANCE = 6;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Direct manipulation on the picture: click to select, drag to move, pull a
 * handle to resize. Elements stick to the centre, the margins and each other.
 */
export default function StageOverlay({ player, items, selectedId, styleOf, onSelect, onPreview, onCommit }) {
  const host = useRef(null);
  const [box, setBox] = useState(null);
  const [hover, setHover] = useState(null);
  const [drag, setDrag] = useState(null);
  const stop = useRef(null);
  const byId = new Map(items.map(item => [item.id, item]));
  const selected = byId.get(selectedId);
  const movable = selected && selected.kind !== 'scene';

  // The outlines follow animations and preview reloads.
  useEffect(() => {
    const update = () => {
      setBox(current => { const next = selectedId ? outlineOf(player, selectedId, host.current) : null; return same(next, current) ? current : next; });
      setHover(current => { if (!current) return current; const next = outlineOf(player, current.id, host.current); return !next ? null : same(next, current.box) ? current : { ...current, box: next }; });
    };
    update();
    const timer = setInterval(update, 150);
    return () => clearInterval(timer);
  }, [player, selectedId]);
  useEffect(() => () => stop.current?.(), []);

  const follow = (event, move, end) => {
    event.preventDefault();
    const finish = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', finish); window.removeEventListener('pointercancel', finish);
      stop.current = null; setDrag(null); end();
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', finish); window.addEventListener('pointercancel', finish);
    stop.current = finish;
  };

  const startMove = event => {
    if (event.button > 0) return;
    // Leaving a text field lets the keyboard act on the element again.
    document.activeElement?.blur?.();
    const under = elementsAt(player, event.clientX, event.clientY).filter(id => byId.has(id));
    if (!under.length) return;
    // Alt reaches what lies underneath, one element further at each click.
    if (event.altKey) { onSelect(under[(under.indexOf(selectedId) + 1) % under.length]); return; }
    const top = under[0];
    // Dragging inside the selected element moves it, even over something it contains.
    const inside = id => { for (let item = byId.get(id); item; item = byId.get(item.parentId)) if (item.id === selectedId) return true; return false; };
    const id = movable && (under.includes(selectedId) && inside(top)) ? selectedId : top;
    if (id !== selectedId) onSelect(id);
    if (byId.get(id).kind === 'scene') return;
    const view = viewportOf(player, host.current), metrics = metricsOf(player, id);
    if (!view || !metrics) return;
    const current = styleOf(id), [tx, ty] = parsePair(current.translate);
    const lines = snapLines(view, neighbourRects(player, id, items.filter(item => item.kind !== 'scene').map(item => item.id)));
    const origin = { x: event.clientX, y: event.clientY };
    let result = null;
    follow(event, move => {
      let dx = move.clientX - origin.x, dy = move.clientY - origin.y;
      if (!result && Math.hypot(dx, dy) < DRAG_START) return;
      dx /= view.scale; dy /= view.scale;
      if (move.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const moved = { ...metrics.rect, x: metrics.rect.x + dx, y: metrics.rect.y + dy };
      const stick = move.altKey ? { dx: 0, dy: 0, guides: {} } : snap(moved, lines, SNAP_DISTANCE / view.scale);
      dx += stick.dx; dy += stick.dy;
      result = { translate: pair(tx + dx / metrics.parentScale, ty + dy / metrics.parentScale) };
      onPreview(id, result);
      setDrag({ view, guides: stick.guides, label: `X ${Math.round(metrics.rect.x + dx)} · Y ${Math.round(metrics.rect.y + dy)}` });
    }, () => {
      if (result) onCommit(id, result);
      // A click without movement goes one level deeper.
      else if (top !== id) onSelect(top);
    });
  };

  const startResize = (event, handle) => {
    event.stopPropagation();
    if (event.button > 0) return;
    const view = viewportOf(player, host.current), metrics = metricsOf(player, selectedId);
    if (!view || !metrics) return;
    const current = styleOf(selectedId), [tx, ty] = parsePair(current.translate), corner = handle.length === 2;
    // The corners of a text enlarge it; its sides change how wide the lines are.
    const scales = corner && selected.kind === 'text';
    const origin = { x: event.clientX, y: event.clientY };
    let result = null;
    follow(event, move => {
      const dx = (move.clientX - origin.x) / view.scale, dy = (move.clientY - origin.y) / view.scale;
      if (!result && Math.hypot(move.clientX - origin.x, move.clientY - origin.y) < DRAG_START) return;
      const keep = scales || (['image', 'video', 'shape'].includes(selected.kind) || selected.name === 'Cerc') !== move.shiftKey;
      const size = resizeRect(metrics.rect, handle, dx, dy, keep);
      let changes;
      if (scales) changes = { scale: String(round((Number(current.scale) || 1) * size.width / metrics.rect.width * 100) / 100) };
      else {
        changes = { 'box-sizing': 'border-box', 'flex-shrink': '0', ...(metrics.inline ? { display: 'inline-block' } : {}) };
        if (handle.includes('e') || handle.includes('w')) Object.assign(changes, { width: `${round(metrics.width + (size.width - metrics.rect.width) / metrics.scale)}px`, 'max-width': 'none' });
        if (handle.includes('n') || handle.includes('s')) Object.assign(changes, { height: `${round(metrics.height + (size.height - metrics.rect.height) / metrics.scale)}px`, 'max-height': 'none' });
      }
      // Resize, see where the element ended up, then keep the opposite side in place.
      onPreview(selectedId, { ...changes, translate: pair(tx, ty) });
      const after = metricsOf(player, selectedId)?.rect || metrics.rect;
      const shift = anchorShift(metrics.rect, after, handle);
      result = { ...changes, translate: pair(tx + shift.dx / metrics.parentScale, ty + shift.dy / metrics.parentScale) };
      onPreview(selectedId, result);
      const shown = metricsOf(player, selectedId)?.rect || after;
      setDrag({ view, guides: {}, label: `${Math.round(shown.width)} × ${Math.round(shown.height)}` });
    }, () => { if (result) onCommit(selectedId, result); });
  };

  const pointAt = event => {
    if (stop.current) return;
    const id = elementsAt(player, event.clientX, event.clientY).find(item => byId.has(item));
    const next = id && id !== selectedId && byId.get(id).kind !== 'scene' ? outlineOf(player, id, host.current) : null;
    setHover(next ? { id, box: next } : null);
  };

  return <div ref={host} className={styles.overlay} data-testid="stage-overlay" title="Click selectează · trage ca să muți · Alt+click pentru elementul de dedesubt"
    onPointerDown={startMove} onPointerMove={pointAt} onPointerLeave={() => setHover(null)} style={movable ? { cursor: 'move' } : undefined}>
    {hover && !drag && <div className={styles.hover} style={hover.box}><span>{byId.get(hover.id)?.label}</span></div>}
    {box && <div className={styles.outline} style={box}>
      {movable && HANDLES.map(handle => <i key={handle} className={`${styles.grip} ${styles[handle]}`} role="button" aria-label={`Redimensionează din ${HANDLE_NAMES[handle]}`} onPointerDown={event => startResize(event, handle)} />)}
    </div>}
    {drag && <>
      {drag.guides.x != null && <div className={styles.guideX} style={{ left: drag.view.left + drag.guides.x * drag.view.scale, top: drag.view.top, height: drag.view.height * drag.view.scale }} />}
      {drag.guides.y != null && <div className={styles.guideY} style={{ top: drag.view.top + drag.guides.y * drag.view.scale, left: drag.view.left, width: drag.view.width * drag.view.scale }} />}
      {box && <div className={styles.badge} role="status" style={{ left: box.left, top: Math.max(4, box.top - 24) }}>{drag.label}</div>}
    </>}
  </div>;
}
