export const MIN_DURATION = 0.5;
export const MAX_DURATION = 120;
const round = value => Math.round(value * 1000) / 1000;

export const clampDuration = value => Math.min(MAX_DURATION, Math.max(MIN_DURATION, Math.round(value * 10) / 10));

/** Same placement rule as the server: gaps (or crossfades) belong to the position. */
export function layoutScenes(original, order) {
  let cursor = original[0]?.start || 0;
  return order.map((item, position) => {
    const start = round(Math.max(0, cursor));
    const next = original[position + 1];
    cursor = start + Number(item.duration) + (next ? next.start - (original[position].start + original[position].duration) : 0);
    return { ...item, start };
  });
}

export function moveItem(list, from, to) {
  if (to < 0 || to >= list.length || from === to) return list;
  const copy = [...list];
  copy.splice(to, 0, ...copy.splice(from, 1));
  return copy;
}
