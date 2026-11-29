import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateTimeline, mapWordsToTimeline, renderNarration } from './narration-timeline.js';

describe('narration timeline', () => {
  it('maps retained words across cuts and inserted pauses', () => {
    const clips = validateTimeline([{type:'source', start:0, end:1}, {type:'silence', duration:2}, {type:'source', start:2, end:3}], 3);
    expect(mapWordsToTimeline([{text:'one',start:0.2,end:0.8},{text:'cut',start:1.2,end:1.8},{text:'two',start:2.1,end:2.5}], clips)).toEqual([{text:'one',start:0.2,end:0.8},{text:'two',start:3.1,end:3.5}]);
  });
  it('rejects invalid edits before they reach ffmpeg', () => {
    expect(() => validateTimeline([{type:'source', start:0, end:12}], 10)).toThrow();
    expect(() => validateTimeline([{type:'silence', duration:0}], 10)).toThrow();
    expect(() => validateTimeline([{type:'source', start:0, end:2, volume:Infinity}], 10)).toThrow();
  });
  it('renders source slices and silence to a new recording', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'narration-'));
    try {
      const input = path.join(dir, 'original.wav'), output = path.join(dir, 'edited.wav');
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', input]);
      await renderNarration(input, output, [{type:'source',start:0,end:0.5},{type:'silence',duration:0.5},{type:'source',start:1,end:2}], 2);
      const duration = Number(execFileSync('ffprobe', ['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',output], {encoding:'utf8'}));
      expect(duration).toBeCloseTo(2, 1);
    } finally { rmSync(dir, {recursive:true, force:true}); }
  });
});
