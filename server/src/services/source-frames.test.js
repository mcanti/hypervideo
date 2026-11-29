import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chooseTimes, distinctFrames, selectFrames } from './source-frames.js';

describe('choosing times', () => {
  it('keeps the changes, fills the long gaps and respects the limit', () => {
    expect(chooseTimes([], 40, 3)).toEqual([1, 10.75, 20.5]);
    expect(chooseTimes([10, 30], 40, 5)).toEqual([1, 10, 15, 20, 30]);
    const many = chooseTimes(Array.from({ length: 500 }, (_, i) => i + 2), 600, 40);
    expect(many).toHaveLength(40);
    expect([many[0], many.at(-1)]).toEqual([1, 501]);
    // Gaps shorter than a few seconds are not filled.
    expect(chooseTimes([], 5, 100)).toEqual([1, 3]);
  });
  it('drops a frame that looks like the one before it', () => {
    const thumb = value => Buffer.alloc(768, value);
    expect(distinctFrames(Buffer.concat([thumb(10), thumb(11), thumb(80), thumb(80), thumb(10)]))).toEqual([0, 2, 4]);
  });
});

describe('frames of a video', () => {
  let dir, video;
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frames-test-'));
    video = path.join(dir, 'slides.mp4');
    // Four still slides of 6 seconds each.
    const inputs = ['red', 'blue', 'white', 'black'].flatMap(color => ['-f', 'lavfi', '-i', `color=c=${color}:size=640x360:rate=25:duration=6`]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-filter_complex', 'concat=n=4:v=1:a=0', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video]);
  }, 60000);
  afterAll(() => fs.rm(dir, { recursive: true, force: true }));

  it('takes one frame for each different picture, just after it appears', async () => {
    const frames = await selectFrames(video, { length: 24, max: 40, dir: path.join(dir, 'all') });
    expect(frames.map(frame => Math.floor(frame.t / 6))).toEqual([0, 1, 2, 3]);
    for (const frame of frames) expect((await fs.stat(frame.file)).size).toBeGreaterThan(100);
  }, 60000);
  it('looks only at the asked part, counting time from its start', async () => {
    const frames = await selectFrames(video, { from: 12, length: 12, max: 40, dir: path.join(dir, 'part') });
    expect(frames.map(frame => Math.floor(frame.t / 6))).toEqual([0, 1]);
  }, 60000);
});
