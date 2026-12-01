/** Arithmetic of moving and resizing, in the pixels of the video frame. */
export const SAFE_MARGIN = 0.06;
export const round = value => Math.round(value * 10) / 10;

/** `12px 4px`, `12px` or nothing as [x, y]. */
export const parsePair = value => {
  if (!value || value === 'none') return [0, 0];
  const [x, y = '0'] = String(value).trim().split(/\s+/);
  return [parseFloat(x) || 0, parseFloat(y) || 0];
};
export const pair = (x, y) => `${round(x)}px ${round(y)}px`;

/** The lines an element can stick to: the frame, its safe margin and other elements. */
export function snapLines(frame, others = []) {
  const margin = Math.round(Math.min(frame.width, frame.height) * SAFE_MARGIN);
  const axis = (size, start, length) => [0, margin, size / 2, size - margin, size, ...others.flatMap(rect => [rect[start], rect[start] + rect[length] / 2, rect[start] + rect[length]])];
  return { x: axis(frame.width, 'x', 'width'), y: axis(frame.height, 'y', 'height') };
}

/** The shift that puts an edge or the middle of `rect` on a nearby line, and that line. */
export function snap(rect, lines, threshold) {
  const along = (candidates, start, length) => {
    let best = null;
    // The middle wins a tie, as it is what people centre by.
    for (const point of [start + length / 2, start, start + length]) {
      for (const line of candidates) {
        const shift = line - point;
        if (Math.abs(shift) <= threshold && (!best || Math.abs(shift) < Math.abs(best.shift) - 0.01)) best = { shift, line };
      }
    }
    return best;
  };
  const x = along(lines.x, rect.x, rect.width), y = along(lines.y, rect.y, rect.height);
  return { dx: x?.shift || 0, dy: y?.shift || 0, guides: { x: x ? x.line : null, y: y ? y.line : null } };
}

/** The size after dragging a handle (`n`, `se`, …) by (dx, dy). */
export function resizeRect(start, handle, dx, dy, keepRatio) {
  const horizontal = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const vertical = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  let width = Math.max(8, start.width + horizontal * dx), height = Math.max(8, start.height + vertical * dy);
  if (keepRatio && horizontal && vertical) {
    // The direction dragged further, relative to the size, leads.
    const factor = Math.abs(width / start.width - 1) > Math.abs(height / start.height - 1) ? width / start.width : height / start.height;
    width = Math.max(8, start.width * factor); height = Math.max(8, start.height * factor);
  }
  return { width, height };
}

/** How far a resized element must shift for the opposite side to stay where it was. */
export const anchorShift = (before, after, handle) => ({
  dx: handle.includes('w') ? before.x + before.width - (after.x + after.width) : before.x - after.x,
  dy: handle.includes('n') ? before.y + before.height - (after.y + after.height) : before.y - after.y,
});

/** Where an element goes when aligned to the frame, keeping the safe margin. */
export function alignedPosition(rect, frame, axis, side) {
  const margin = Math.round(Math.min(frame.width, frame.height) * SAFE_MARGIN);
  const size = axis === 'x' ? frame.width : frame.height, own = axis === 'x' ? rect.width : rect.height;
  return side === 'start' ? margin : side === 'end' ? size - margin - own : (size - own) / 2;
}
