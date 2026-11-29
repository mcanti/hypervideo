import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findVideoLink, findVideoAsset, parseTime, clock, usableMoments, analyzeVideo, uploadVideo } from './source-video.js';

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
  it('sends the link with the request and reads the structured answer', async () => {
    process.env.GEMINI_API_KEY = 'test';
    const api = vi.fn(async () => new Response(JSON.stringify({ usage: { total_tokens: 10 }, steps: [{ type: 'processing_call' }, { type: 'model_output', content: [{ type: 'text', text: '{"title":"T","summary":"S","moments":[{"idea":"i"}]}' }] }] })));
    vi.stubGlobal('fetch', api);
    const result = await analyzeVideo({ uri: 'https://www.youtube.com/watch?v=PmkWP0muTqI' }, { brief: 'sumar în română', seconds: 60 });
    expect(result).toMatchObject({ title: 'T', summary: 'S', tokens: 10, moments: [{ idea: 'i' }] });
    const body = JSON.parse(api.mock.calls[0][1].body);
    expect(body.input[0]).toEqual({ type: 'video', uri: 'https://www.youtube.com/watch?v=PmkWP0muTqI', processing: 'agentic' });
    expect(body.input[1].text).toContain('sumar în română');
    expect(body.input[1].text).toContain('8 main points');
    api.mockImplementationOnce(async () => new Response('{"steps":[]}'));
    await expect(analyzeVideo({ uri: 'u' }, { brief: 'b', seconds: 30 })).rejects.toThrow(/analiză/);
  });
  it('uploads a local video, waits for it and deletes it afterwards', async () => {
    process.env.GEMINI_API_KEY = 'test';
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'upload-')), file = path.join(dir, 'v.mp4');
    await fs.writeFile(file, 'video');
    const states = ['PROCESSING', 'ACTIVE'];
    const api = vi.fn(async (url, options) => {
      if (options.headers['X-Goog-Upload-Command'] === 'start') return new Response('', { headers: { 'x-goog-upload-url': 'https://upload.example/session' } });
      if (url === 'https://upload.example/session') return new Response(JSON.stringify({ file: { name: 'files/1', state: 'PROCESSING' } }));
      if (options.method === 'DELETE') return new Response('{}');
      return new Response(JSON.stringify({ name: 'files/1', uri: 'gemini://1', mimeType: 'video/mp4', state: states.shift() }));
    });
    vi.stubGlobal('fetch', api);
    const video = await uploadVideo(file, 'video/mp4', { pollMs: 1 });
    expect(video).toMatchObject({ uri: 'gemini://1', mimeType: 'video/mp4' });
    await video.remove();
    expect(api.mock.calls.at(-1)[1].method).toBe('DELETE');
    await fs.rm(dir, { recursive: true, force: true });
  });
});
