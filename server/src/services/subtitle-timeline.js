/** Group word-level timestamps without guessing timing from character counts. */
export function groupWords(words, { maxChars = 42, maxDuration = 5, maxGap = 0.8 } = {}) {
  const groups = [];
  for (const word of words) {
    if (!word.text?.trim() || !Number.isFinite(word.start) || !Number.isFinite(word.end) || word.end <= word.start) continue;
    let current = groups.at(-1);
    if (!current || current.text.length + word.text.trim().length + 1 > maxChars || word.end - current.start > maxDuration || word.start - current.end > maxGap) {
      current = { start: word.start, end: word.end, text: word.text.trim(), words: [word] };
      groups.push(current);
    } else {
      current.text += ` ${word.text.trim()}`;
      current.end = word.end;
      current.words.push(word);
    }
  }
  return groups;
}

export function validateCues(cues) {
  if (!Array.isArray(cues) || cues.length > 10000) throw new Error('Invalid subtitle cues.');
  return cues.map(cue => {
    const start = Number(cue.start), end = Number(cue.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || typeof cue.text !== 'string' || cue.text.length > 5000) throw new Error('Invalid subtitle cue.');
    return { start, end, text: cue.text };
  });
}

function timestamp(seconds, separator) {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}${separator}${String(ms % 1000).padStart(3,'0')}`;
}

export function formatSubtitles(cues, format = 'vtt') {
  if (!['vtt','srt'].includes(format)) throw new Error('Unsupported subtitle format.');
  const blocks = validateCues(cues).map((cue, index) => `${index + 1}\n${timestamp(cue.start, format === 'srt' ? ',' : '.')} --> ${timestamp(cue.end, format === 'srt' ? ',' : '.')}\n${cue.text.replace(/\r/g, '')}`);
  return `${format === 'vtt' ? 'WEBVTT\n\n' : ''}${blocks.join('\n\n')}\n`;
}
