/**
 * The frames shown to the AI, chosen locally with ffmpeg: where the picture
 * changes, evenly filled where it does not, without near duplicates.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { ffmpeg } from './source-footage.js';

const SCENE_THRESHOLD = 0.08, SAMPLES_PER_SECOND = 4, WIDTH = 512, MIN_GAP = 4;
const THUMB = 16 * 16 * 3, SAME_PICTURE = 2;

/** At most `max` times: scene changes first, then the middles of the longest gaps. */
export function chooseTimes(changes, length, max) {
  let times = [...new Set([Math.min(1, length / 2), ...changes])].sort((a, b) => a - b);
  if (times.length > max) times = Array.from({ length: max }, (_, i) => times[Math.round(i * (times.length - 1) / (max - 1))]);
  while (times.length < max) {
    const edges = [0, ...times, length];
    let gap = 0, from = 0;
    for (let i = 1; i < edges.length; i++) if (edges[i] - edges[i - 1] > gap) { gap = edges[i] - edges[i - 1]; from = edges[i - 1]; }
    if (gap < MIN_GAP) break;
    times = [...times, from + gap / 2].sort((a, b) => a - b);
  }
  return times;
}

/** Indexes of the thumbnails that differ from the one kept before them. */
export function distinctFrames(thumbnails) {
  const kept = [];
  let last = null;
  for (let index = 0; (index + 1) * THUMB <= thumbnails.length; index++) {
    const current = thumbnails.subarray(index * THUMB, (index + 1) * THUMB);
    let difference = 0;
    if (last) for (let i = 0; i < THUMB; i++) difference += Math.abs(current[i] - last[i]);
    if (!last || difference / THUMB > SAME_PICTURE) { kept.push(index); last = current; }
  }
  return kept;
}

/** JPEGs of `length` seconds of a video starting at `from`; times count from there. */
export async function selectFrames(file, { from = 0, length, max = 100, dir }) {
  const input = ['-ss', String(from), '-t', String(length), '-i', file, '-an'];
  const scan = await ffmpeg([...input, '-vf', `fps=${SAMPLES_PER_SECOND},scale=320:-2,select='gt(scene,${SCENE_THRESHOLD})',showinfo`, '-f', 'null', '-'], 900_000);
  // A moment after a change, so a transition has finished.
  const changes = [...scan.log.matchAll(/pts_time:\s*([\d.]+)/g)].map(match => Math.max(0, Math.min(length - 0.5, Number(match[1]) + 0.75)));
  const samples = [...new Set(chooseTimes(changes, length, max).map(time => Math.min(Math.round(time * SAMPLES_PER_SECOND), Math.max(0, Math.floor((length - 0.3) * SAMPLES_PER_SECOND)))))];
  const folder = path.join(dir, 'frames'), thumbs = path.join(dir, 'thumbnails.raw');
  await fs.mkdir(folder, { recursive: true });
  const wanted = samples.map(sample => `eq(n\\,${sample})`).join('+');
  await ffmpeg([...input, '-filter_complex', `[0:v]fps=${SAMPLES_PER_SECOND},select='${wanted}',split=2[a][b];[a]scale=${WIDTH}:-2[j];[b]scale=16:16,format=rgb24[t]`,
    '-map', '[j]', '-fps_mode', 'vfr', '-q:v', '5', path.join(folder, '%04d.jpg'), '-map', '[t]', '-fps_mode', 'vfr', '-f', 'rawvideo', thumbs], 900_000);
  const files = (await fs.readdir(folder)).sort();
  return distinctFrames(await fs.readFile(thumbs)).filter(index => files[index])
    .map(index => ({ t: samples[index] / SAMPLES_PER_SECOND, file: path.join(folder, files[index]) }));
}
