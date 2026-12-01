import { useRef, useState } from 'react';

// Typing or dragging a colour sends many changes; they count as one step.
const MERGE_WINDOW = 1500;
const mergeKey = op => op.type === 'setStyle' ? `style:${op.id}:${Object.keys(op.styles).sort()}`
  : op.type === 'setText' ? `text:${op.id}:${op.index}`
    : op.type === 'setAnimation' ? `animation:${op.id}` : '';

export const newElementId = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Inline styles the user has changed on an element, newest last. */
export const pendingStyle = (ops, id) => Object.assign({}, ...ops.filter(op => (op.type === 'setStyle' || op.type === 'move') && op.id === id).map(op => op.styles));
export const pendingText = (ops, id, index) => ops.findLast(op => op.type === 'setText' && op.id === id && op.index === index)?.value;
export const pendingAnimation = (ops, id) => ops.findLast(op => op.type === 'setAnimation' && op.id === id)?.animation;
export const deletedScenes = ops => new Set(ops.filter(op => op.type === 'deleteScene').map(op => op.sceneId));

/** The list of element changes, with undo and redo. */
export default function useElementEdits() {
  const [history, setHistory] = useState({ ops: [], undone: [] });
  const last = useRef({ key: '', at: 0 });
  const forget = () => { last.current = { key: '', at: 0 }; };

  // `merge: false` keeps a change as its own undo step, such as one drag.
  const push = (op, options = {}) => {
    const key = options.merge === false ? '' : mergeKey(op), at = Date.now();
    const merge = !!key && last.current.key === key && at - last.current.at < MERGE_WINDOW;
    last.current = { key, at };
    setHistory(({ ops }) => ({ ops: [...(merge ? ops.slice(0, -1) : ops), op], undone: [] }));
  };
  const undo = () => { forget(); setHistory(({ ops, undone }) => ops.length ? { ops: ops.slice(0, -1), undone: [ops.at(-1), ...undone] } : { ops, undone }); };
  const redo = () => { forget(); setHistory(({ ops, undone }) => undone.length ? { ops: [...ops, undone[0]], undone: undone.slice(1) } : { ops, undone }); };
  const reset = () => { forget(); setHistory({ ops: [], undone: [] }); };

  return { ops: history.ops, canUndo: history.ops.length > 0, canRedo: history.undone.length > 0, push, undo, redo, reset };
}
