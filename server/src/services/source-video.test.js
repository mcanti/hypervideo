import { describe, it, expect, vi, afterEach } from 'vitest';
import { findVideoLink, findVideoAsset, findLinkAsset, withoutVideoLinks, analysisChoices, parseTime, clock, usableMoments, analyzeVideo } from './source-video.js';
import { sourceSettings } from './youtube-assets.js';

afterEach(() => { vi.unstubAllGlobals(); delete process.env.GEMINI_API_KEY; });

describe('which video a brief is about', () => {
  it('recognises YouTube video links in the middle of a sentence', () => {
    for (const link of ['https://www.youtube.com/watch?v=PmkWP0muTqI', 'https://youtu.be/PmkWP0muTqI?si=abc', 'https://m.youtube.com/watch?app=desktop&v=PmkWP0muTqI&t=10s', 'https://youtube.com/shorts/PmkWP0muTqI']) {
      expect(findVideoLink(`creează un sumar de la ${link} te rog`), link).toMatchObject({ id: 'PmkWP0muTqI', url: 'https://www.youtube.com/watch?v=PmkWP0muTqI' });
    }
    expect(findVideoLink('(https://youtu.be/PmkWP0muTqI)').found).toBe('https://youtu.be/PmkWP0muTqI');
    for (const other of ['https://www.youtube.com/@KevinChee', 'https://youtube.com/playlist?list=PL1', 'https://evil.com/youtube.com/watch?v=PmkWP0muTqI', 'https://youtube.com.evil.com/watch?v=PmkWP0muTqI', 'https://youtu.be/PmkWP0muTqIxx', 'fără link']) {
      expect(findVideoLink(other), other).toBeNull();
    }
  });
  it('treats an uploaded clip as a source only when a summary of it is asked for', () => {
    const assets = [{ id: 'aaaa-1', kind: 'video' }, { id: 'bbbb-2', kind: 'image' }];
    expect(findVideoAsset('Fă un sumar al @[clip](aaaa-1)', assets)).toBe(assets[0]);
    expect(findVideoAsset('Rezumă @[clip](aaaa-1) în română', assets)).toBe(assets[0]);
    expect(findVideoAsset('Pune @[clip](aaaa-1) pe fundal', assets)).toBeNull();
    expect(findVideoAsset('Fă un sumar cu @[poza](bbbb-2)', assets)).toBeNull();
    expect(findVideoAsset('Fă un sumar', assets)).toBeNull();
  });
});

describe('YouTube materials', () => {
  const assets = [{ id: 'aaaa-1', kind: 'youtube' }, { id: 'bbbb-2', kind: 'youtube' }, { id: 'cccc-3', kind: 'video' }];
  it('summarises the first one the brief mentions, whatever words are used', () => {
    expect(findLinkAsset('Prezintă @[b](bbbb-2) și apoi @[a](aaaa-1)', assets)).toBe(assets[1]);
    expect(findLinkAsset('sumar al @[c](cccc-3)', assets)).toBeNull();
    expect(findLinkAsset('fără mențiuni', assets)).toBeNull();
  });
  it('removes web addresses from a brief', () => {
    expect(withoutVideoLinks('vezi https://youtu.be/PmkWP0muTqI?si=1 și (https://www.youtube.com/watch?v=PmkWP0muTqI)', 'X')).toBe('vezi X și (X)');
  });
  it('saves only usable choices', () => {
    expect(sourceSettings({ rights: true })).toEqual({ rights: true, narration: true, duration: 60, from: '', to: '', frames: 100 });
    expect(sourceSettings({ rights: 'true', narration: false, duration: 999, from: ' 1:00 ', to: '2:00', frames: 40, extra: 1 })).toEqual({ rights: false, narration: false, duration: 120, from: '1:00', to: '2:00', frames: 40 });
    expect(sourceSettings(undefined)).toMatchObject({ rights: false, duration: 60 });
    expect(() => sourceSettings({ from: '2:00', to: '1:00' })).toThrow(/Interval invalid/);
    expect(analysisChoices({ from: '1:00:00', frames: '70' })).toEqual({ range: { start: 3600, end: null }, maxFrames: 70 });
    expect(analysisChoices()).toEqual({ range: null, maxFrames: 100 });
  });
});

describe('moments', () => {
  it('reads times', () => {
    expect([parseTime('01:58'), parseTime('1:02:03'), parseTime('75'), parseTime(9.5), parseTime('0:05.5')]).toEqual([118, 3723, 75, 9.5, 5.5]);
    expect([parseTime('abc'), parseTime(-1), parseTime(null)]).toEqual([null, null, null]);
    expect([clock(118), clock(3723)]).toEqual(['01:58', '1:02:03']);
  });
  it('keeps short clips inside the video, without overlaps, up to a quotation of footage', () => {
    const at = (start, end, kind = 'clip', idea = 'idee') => ({ start, end, kind, idea, shows: 's' });
    const moments = usableMoments([at('00:50', '01:30'), at('00:10', '00:11'), at('00:12', '00:30'), at('00:14', '00:16'), at('05:00', '05:05'), at('00:40', '00:44', 'frame'), at('bad', '1'), at('00:30', '00:33', 'clip', '  ')], 100);
    // 25% of 100s allows 25s of clips; the 8s limit and the order apply.
    expect(moments.map(moment => [moment.start, moment.end, moment.kind])).toEqual([[10, 12, 'clip'], [12, 20, 'clip'], [40, 44, 'frame'], [50, 58, 'clip']]);
    const short = usableMoments([at('00:00', '00:06'), at('00:10', '00:16'), at('00:20', '00:26')], 40);
    expect(short.map(moment => moment.kind)).toEqual(['clip', 'frame', 'frame']);
    expect(usableMoments(null, 100)).toEqual([]);
    expect(usableMoments(Array.from({ length: 80 }, (_, i) => at(i * 10, i * 10 + 8)), 3600).filter(moment => moment.kind === 'clip').length).toBeLessThanOrEqual(7);
  });
});

describe('Gemini', () => {
  const answer = { usageMetadata: { totalTokenCount: 120, promptTokenCount: 100, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 20 }, { modality: 'IMAGE', tokenCount: 80 }] },
    candidates: [{ content: { parts: [{ text: '{"title":"T","summary":"S","moments":[{"idea":"i"}]}' }] } }] };

  it('sends only frames and the transcript, never the video or its address', async () => {
    process.env.GEMINI_API_KEY = 'test';
    const api = vi.fn(async () => new Response(JSON.stringify(answer)));
    vi.stubGlobal('fetch', api);
    const frames = [{ t: 1, data: Buffer.from('a') }, { t: 75, data: Buffer.from('b') }];
    const result = await analyzeVideo({ frames, transcript: [{ start: 3, end: 5, text: 'Salut' }], brief: 'sumar în română', seconds: 60 });
    expect(result).toMatchObject({ title: 'T', summary: 'S', tokens: { total: 120, input: 100, images: 80 }, moments: [{ idea: 'i' }] });
    const [url, options] = api.mock.calls[0], body = JSON.parse(options.body), parts = body.contents[0].parts;
    expect(url).toContain(':generateContent');
    expect(body.generationConfig.mediaResolution).toBe('MEDIA_RESOLUTION_LOW');
    expect(parts[0].text).toContain('sumar în română');
    expect(parts[0].text).toContain('8 main points');
    expect(parts.slice(1, 5)).toEqual([{ text: '[frame 00:01]' }, { inlineData: { mimeType: 'image/jpeg', data: 'YQ==' } },
      { text: '[frame 01:15]' }, { inlineData: { mimeType: 'image/jpeg', data: 'Yg==' } }]);
    expect(parts[5].text).toBe('Transcript:\n[00:03] Salut');
    expect(parts.filter(part => part.inlineData).every(part => part.inlineData.mimeType === 'image/jpeg')).toBe(true);
    expect(options.body).not.toMatch(/youtube|fileData|file_data|video\//i);
  });

  it('says when there is no speech, and rejects an unreadable answer', async () => {
    process.env.GEMINI_API_KEY = 'test';
    const api = vi.fn(async () => new Response(JSON.stringify(answer)));
    vi.stubGlobal('fetch', api);
    await analyzeVideo({ frames: [{ t: 1, data: Buffer.from('a') }], brief: 'b', seconds: 30 });
    const parts = JSON.parse(api.mock.calls[0][1].body).contents[0].parts;
    expect(parts[0].text).toContain('no transcript');
    expect(parts).toHaveLength(3);
    api.mockImplementationOnce(async () => new Response('{"candidates":[]}'));
    await expect(analyzeVideo({ frames: [], brief: 'b', seconds: 30 })).rejects.toThrow(/analiză/);
  });
});
