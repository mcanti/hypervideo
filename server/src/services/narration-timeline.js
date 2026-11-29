import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

/** Ordered, non-destructive edits. Source slices refer to the original recording. */
export function validateTimeline(clips, sourceDuration) {
  if (!Array.isArray(clips) || !clips.length || clips.length > 500) throw new Error('Provide between 1 and 500 audio clips.');
  if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) throw new Error('Invalid source duration.');
  let total = 0;
  return clips.map(clip => {
    if (clip.type === 'silence') {
      const duration = Number(clip.duration);
      if (!Number.isFinite(duration) || duration <= 0 || duration > 120) throw new Error('Invalid pause duration.');
      total += duration;
      if (total > 3600) throw new Error('Audio timeline is too long.');
      return { type: 'silence', duration };
    }
    if (clip.type !== 'source') throw new Error('Invalid audio clip type.');
    const start = Number(clip.start), end = Number(clip.end), volume = clip.volume === undefined ? 1 : Number(clip.volume);
    if (![start, end, volume].every(Number.isFinite) || start < 0 || end <= start || end > sourceDuration + 0.001 || volume < 0 || volume > 2) throw new Error('Invalid source clip.');
    total += end - start;
    if (total > 3600) throw new Error('Audio timeline is too long.');
    return { type: 'source', start, end, volume };
  });
}

/** Map aligned words to retained source slices, omitting cut or partial words. */
export function mapWordsToTimeline(words, clips) {
  let offset = 0;
  const mapped = [];
  for (const clip of clips) {
    if (clip.type === 'silence') { offset += clip.duration; continue; }
    for (const word of words) {
      if (word.start >= clip.start && word.end <= clip.end && word.end > word.start) {
        mapped.push({ ...word, start: Math.round((offset + word.start - clip.start) * 1000) / 1000, end: Math.round((offset + word.end - clip.start) * 1000) / 1000 });
      }
    }
    offset += clip.end - clip.start;
  }
  return mapped;
}

/** Compile without modifying the input file. Arguments are passed directly to ffmpeg. */
export async function renderNarration(inputPath, outputPath, clips, sourceDuration) {
  const edits = validateTimeline(clips, sourceDuration);
  const filters = edits.map((clip, i) => clip.type === 'source'
    ? `[0:a]atrim=start=${clip.start}:end=${clip.end},asetpts=PTS-STARTPTS,volume=${clip.volume},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
    : `anullsrc=r=48000:cl=stereo,atrim=duration=${clip.duration},asetpts=PTS-STARTPTS[a${i}]`);
  filters.push(`${edits.map((_, i) => `[a${i}]`).join('')}concat=n=${edits.length}:v=0:a=1[out]`);
  await run('ffmpeg', ['-nostdin', '-y', '-i', inputPath, '-filter_complex', filters.join(';'), '-map', '[out]', '-c:a', 'pcm_s16le', outputPath], { timeout: 120000, maxBuffer: 1024 * 1024 });
}
