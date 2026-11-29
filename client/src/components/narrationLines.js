/** Pure timing logic of narration lines; placement mirrors the server. */
const GAP = 0.1, TAIL = 0.3, WORDS_PER_SECOND = 1.9;
const round = value => Math.round(value * 1000) / 1000;
const tidy = value => (value || '').replace(/\s+/g, ' ').trim();

/** A line without its own voice is read by the narration's voice. */
export const voiceOf = (script, line) => line.voice || script.voice;

/** Everything that changes how a line sounds; a new value needs new audio. */
export const signature = (script, line) => JSON.stringify([voiceOf(script, line), tidy(script.style), tidy(line.direction), tidy(line.text), line.take || 0]);
export const isFresh = (script, line) => !!line.key && line.spoken === signature(script, line);
export const estimate = text => round(tidy(text).split(' ').filter(Boolean).length / WORDS_PER_SECOND + 0.3);

/** The editable copy of a script received from the server. */
export function openScript(script) {
  if (!script) return null;
  const copy = { voice: script.voice, style: script.style || '' };
  copy.segments = script.segments.map(line => ({ ...line, direction: line.direction || '', offset: line.offset || 0, spoken: line.key ? signature(copy, line) : null }));
  return copy;
}

/** What is saved: words, delivery and timing, without audio bookkeeping. */
export const scriptPayload = script => ({
  voice: script.voice, style: script.style,
  segments: script.segments.map(({ id, sceneId, offset, start, text, direction, voice, take }) => ({ id, sceneId, offset, ...(sceneId && start ? { start } : {}), text, direction, ...(voice ? { voice } : {}), ...(take ? { take } : {}) })),
});
export const scriptSignature = script => script ? JSON.stringify(scriptPayload(script).segments.map(({ start, ...line }) => line).concat([script.voice, script.style])) : '';

export function placeLines(script, blocks) {
  if (!script) return [];
  const byId = new Map(blocks.map(block => [block.id, block]));
  let end = 0;
  return script.segments.map((line, index) => {
    const block = byId.get(line.sceneId);
    const wanted = block ? block.start + line.offset : line.sceneId ? line.start ?? line.offset : line.offset;
    const fresh = isFresh(script, line);
    return { line, index, block, fresh, wanted: Math.max(0, wanted), duration: fresh ? line.duration : estimate(line.text) };
  }).sort((a, b) => a.wanted - b.wanted || a.index - b.index).map(item => {
    const start = round(Math.max(item.wanted, end ? end + GAP : 0));
    end = start + item.duration;
    return { ...item, start, end: round(end), overflow: item.block ? Math.max(0, round(end - item.block.start - Number(item.block.duration))) : 0 };
  });
}

/** The scene under a moment, and the offset of that moment inside it. */
export function anchorAt(blocks, time) {
  const block = [...blocks].reverse().find(item => time >= item.start) || blocks[0];
  return block ? { sceneId: block.id, offset: round(Math.round((time - block.start) * 10) / 10) } : { sceneId: null, offset: round(Math.max(0, time)) };
}

/** Durations that let every scene hold its own lines. */
export function fittedDurations(placed, blocks) {
  return blocks.map(block => {
    const own = placed.filter(item => item.line.sceneId === block.id);
    let end = 0;
    for (const item of own) end = Math.max(item.line.offset, end ? end + GAP : 0) + item.duration;
    return { id: block.id, duration: own.length ? Math.max(Number(block.duration), Math.ceil((end + TAIL) * 10) / 10) : Number(block.duration) };
  });
}
