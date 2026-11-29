import { describe, it, expect } from 'vitest';
import { groupWords, formatSubtitles } from './subtitle-timeline.js';

describe('subtitle timeline', () => {
  it('uses word timings and splits at long pauses', () => {
    const result = groupWords([{text:'Bună',start:0.2,end:0.6},{text:'lume',start:0.7,end:1},{text:'din nou',start:2,end:2.6}]);
    expect(result.map(({start,end,text}) => ({start,end,text}))).toEqual([{start:0.2,end:1,text:'Bună lume'},{start:2,end:2.6,text:'din nou'}]);
  });
  it('exports compatible timestamps and rejects invalid cues', () => {
    expect(formatSubtitles([{start:1.25,end:2.5,text:'Salut'}], 'srt')).toContain('00:00:01,250 --> 00:00:02,500');
    expect(formatSubtitles([{start:1.25,end:2.5,text:'Salut'}], 'vtt')).toMatch(/^WEBVTT/);
    expect(() => formatSubtitles([{start:3,end:2,text:'bad'}])).toThrow();
  });
});
