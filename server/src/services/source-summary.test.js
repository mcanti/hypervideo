import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

// Gemini is replaced, yt-dlp and the transcription worker are stand-ins, ffmpeg is real.
const analyze = vi.fn();
vi.mock('./source-video.js', async original => ({ ...await original(), analyzeVideo: (...args) => analyze(...args) }));
const { prepareSummary, summaryPrompt, addCredit, analysedPart } = await import('./source-summary.js');
const { probeSource, downloadSource, videoFacts } = await import('./source-footage.js');
const { studioWrite, studioRead, assetFile } = await import('./studio-store.js');

const URL_ = 'https://www.youtube.com/watch?v=PmkWP0muTqI', projectId = '11111111-1111-4111-8111-111111111111';
let dir, sample, log, previous, worker, heard = [];
const calls = async () => (await fs.readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line));

beforeAll(async () => {
  previous = { STUDIO_DIR: process.env.STUDIO_DIR, YTDLP_PATH: process.env.YTDLP_PATH, WHISPERX_URL: process.env.WHISPERX_URL };
  worker = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      heard.push({ url: req.url, audio: Buffer.from(JSON.parse(Buffer.concat(chunks)).audio, 'base64').length });
      res.end(JSON.stringify({ language: 'en', device: 'cpu', segments: [{ start: 1, end: 3, text: ' Salut ' }, { start: 4, end: 5, text: ' ' }] }));
    });
  });
  await new Promise(resolve => worker.listen(0, '127.0.0.1', resolve));
  process.env.WHISPERX_URL = `http://127.0.0.1:${worker.address().port}`;
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'summary-'));
  process.env.STUDIO_DIR = path.join(dir, 'studio');
  sample = path.join(dir, 'sample.mp4'); log = path.join(dir, 'calls.log');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=25:duration=40', '-f', 'lavfi', '-i', 'sine=duration=40', '-c:a', 'aac', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', sample]);
  const fake = path.join(dir, 'yt-dlp');
  await fs.writeFile(fake, `#!${process.execPath}
const fs = require('fs'), args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
if (process.env.FAKE_YTDLP_ERROR) { console.error(process.env.FAKE_YTDLP_ERROR); process.exit(1); }
if (args.includes('--dump-single-json')) console.log(JSON.stringify({ title: 'Titlu <real>', channel: 'Autor', duration: Number(process.env.FAKE_DURATION || 40) }));
else fs.copyFileSync(${JSON.stringify(sample)}, args[args.indexOf('-o') + 1].replace('%(ext)s', 'mp4'));
`);
  await fs.chmod(fake, 0o755);
  process.env.YTDLP_PATH = fake;
  await studioWrite(data => { data.projects.push({ id: projectId, name: 'P', updatedAt: '' }); });
}, 60000);
afterAll(async () => {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await new Promise(resolve => worker.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  heard = [];
  delete process.env.FAKE_YTDLP_ERROR; delete process.env.FAKE_DURATION;
  await fs.rm(log, { force: true });
  analyze.mockReset();
  analyze.mockResolvedValue({ title: 'alt titlu', summary: 'Rezumat.', tokens: { total: 5, input: 4, images: 3 }, moments: [
    { idea: 'Prima idee', shows: 'bare', start: '00:02', end: '00:07', kind: 'clip' },
    { idea: 'A doua idee', shows: 'un grafic', start: '00:20', end: '00:24', kind: 'frame' },
  ] });
});

describe('preparing a recap', () => {
  it('cuts the chosen moments into project materials and reuses them for the same request', async () => {
    const progress = [];
    const request = { projectId, source: { url: URL_ }, brief: 'sumar', seconds: 60, onProgress: message => progress.push(message) };
    const result = await prepareSummary(request);
    expect(result).toMatchObject({ title: 'Titlu <real>', author: 'Autor', width: 1920, height: 1080, summary: 'Rezumat.' });
    expect(result.moments.map(moment => [moment.asset.kind, moment.asset.mime])).toEqual([['video', 'video/mp4'], ['image', 'image/jpeg']]);
    const clip = await videoFacts(assetFile(projectId, result.moments[0].asset.id));
    expect([clip.width, clip.height, Math.round(clip.duration)]).toEqual([1280, 720, 5]);
    expect(result.moments[1].asset).toMatchObject({ name: 'Sursă 00:20 · A doua idee', sourceUrl: URL_, source: { url: URL_, title: 'Titlu <real>', start: 20, end: 24, idea: 'A doua idee' } });
    expect(progress.at(-1)).toContain('2 din 2');
    const [probe, download] = await calls();
    expect(probe.slice(0, 5)).toEqual(['--ignore-config', '--no-playlist', '--no-progress', '--js-runtimes', 'node']);
    expect(download.slice(-2)).toEqual(['--', URL_]);
    expect(download).toContain('--max-filesize');
    expect(download).not.toContain('--download-sections');
    // The original sound comes along, for the local transcript.
    expect(download[download.indexOf('-f') + 1]).toContain('format_note*=original');
    // The AI gets JPEG frames and the transcript made by our own worker.
    const [sent] = analyze.mock.calls[0];
    expect(Object.keys(sent).sort()).toEqual(['brief', 'frames', 'seconds', 'transcript']);
    expect(sent.frames.length).toBeGreaterThan(0);
    expect(sent.frames.length).toBeLessThanOrEqual(100);
    expect(sent.frames.every(frame => frame.data.subarray(0, 2).toString('hex') === 'ffd8')).toBe(true);
    expect(sent.transcript).toEqual([{ start: 1, end: 3, text: 'Salut' }]);
    expect(heard).toEqual([{ url: '/transcribe', audio: expect.any(Number) }]);
    expect(heard[0].audio).toBeGreaterThan(1000);
    expect(result.consumption).toMatchObject({ frames: sent.frames.length, frameLimit: 100, transcriptCharacters: 5, language: 'en', transcribedOn: 'cpu', tokens: { total: 5 }, part: null });
    // The download is not kept.
    expect((await fs.readdir(os.tmpdir())).filter(name => name.startsWith('www2video-source-'))).toEqual([]);

    const again = await prepareSummary(request);
    expect(again.moments.map(moment => moment.asset.id)).toEqual(result.moments.map(moment => moment.asset.id));
    expect(analyze).toHaveBeenCalledTimes(1);
    // Once a material is removed, the work is done again.
    await studioWrite(data => { data.assets = data.assets.filter(asset => asset.id !== result.moments[0].asset.id); });
    await prepareSummary(request);
    expect(analyze).toHaveBeenCalledTimes(2);
    expect((await studioRead(data => data.assets)).length).toBe(3);
  }, 60000);

  it('analyses only the asked part of a very long video, with the times of the whole video', async () => {
    process.env.FAKE_DURATION = '14400';
    const result = await prepareSummary({ projectId, source: { url: URL_ }, brief: 'interval', seconds: 30, range: { start: 3600, end: 3640 }, maxFrames: 40 });
    const [, download] = await calls();
    expect(download[download.indexOf('--download-sections') + 1]).toBe('*3600-3640');
    expect(analyze.mock.calls[0][0].frames.length).toBeLessThanOrEqual(40);
    expect(result.moments.map(moment => [moment.start, moment.end])).toEqual([[3602, 3607], [3620, 3624]]);
    expect(result.consumption).toMatchObject({ frameLimit: 40, part: { start: 3600, end: 3640 } });
    expect(summaryPrompt(result)).toContain('only the part from 1:00:00 to 1:00:40');
  }, 60000);

  it('takes a part of an uploaded file without downloading anything', async () => {
    const asset = { id: '33333333-3333-4333-8333-333333333333', name: 'interviu.mp4' };
    const result = await prepareSummary({ projectId, source: { asset, file: sample }, brief: 'fișier', seconds: 30, range: { start: 10, end: null } });
    expect(await calls()).toEqual([]);
    expect(result).toMatchObject({ url: null, title: 'interviu', consumption: { downloadedMB: 0, part: { start: 10, end: 40 } } });
    expect(result.moments[0].start).toBe(12);
    expect((await fs.stat(sample)).size).toBeGreaterThan(0);
  }, 60000);

  it('checks the part against the length of the video', () => {
    expect(analysedPart(null, 600)).toEqual({ start: 0, end: 600, length: 600, partial: false });
    expect(analysedPart({ start: 60, end: 9999 }, 600)).toMatchObject({ start: 60, end: 600, partial: true });
    expect(() => analysedPart({ start: 700, end: null }, 600)).toThrow(/după sfârșitul/);
    expect(() => analysedPart({ start: 10, end: 15 }, 600)).toThrow(/cel puțin/);
    expect(() => analysedPart(null, 7200)).toThrow(/alege un interval/);
    expect(analysedPart({ start: 3600, end: 7200 }, 7200).length).toBe(3600);
  });

  it('refuses other addresses and long videos, and explains blocked downloads', async () => {
    await expect(probeSource('https://example.com/video')).rejects.toThrow(/YouTube/);
    await expect(probeSource(`${URL_}&list=x`)).rejects.toThrow(/YouTube/);
    expect(await calls()).toEqual([]);
    process.env.FAKE_DURATION = '7200';
    await expect(prepareSummary({ projectId, source: { url: URL_ }, brief: 'lung', seconds: 60 })).rejects.toThrow(/60 de minute/);
    expect(analyze).not.toHaveBeenCalled();
    process.env.FAKE_YTDLP_ERROR = 'ERROR: [youtube] x: Sign in to confirm you\'re not a bot';
    await expect(downloadSource(URL_, dir)).rejects.toThrow(/blochează.*Materiale/);
    process.env.YTDLP_PATH_BACKUP = process.env.YTDLP_PATH; process.env.YTDLP_PATH = '/nu/exista';
    await expect(probeSource(URL_)).rejects.toThrow(/nu este instalat/);
    process.env.YTDLP_PATH = process.env.YTDLP_PATH_BACKUP; delete process.env.YTDLP_PATH_BACKUP;
  });
});

describe('composition instructions and credit', () => {
  const summary = { title: 'A <b> & B', author: 'Autor', url: URL_, summary: 'S', width: 1280, height: 720, moments: [
    { idea: 'Idee', shows: 'ecran', kind: 'clip', start: 1, end: 6, asset: { id: '22222222-2222-4222-8222-222222222222', mime: 'video/mp4' } },
  ] };
  it('lists every point with its material', () => {
    const prompt = summaryPrompt(summary);
    expect(prompt).toContain('1. Idee\n   Material: media/22222222-2222-4222-8222-222222222222.mp4 (video clip, 5.0s). It shows: ecran');
    expect(prompt).toContain('object-fit:contain');
  });
  it('names the source once, inside the stage, as plain text', () => {
    const html = '<html><body><div id="root" data-composition-id="main" data-width="720"><section id="a"></section></div></body></html>';
    const out = addCredit(html, summary);
    expect(out).toContain('Sursa: A &lt;b&gt; &amp; B · Autor · youtu.be/PmkWP0muTqI</div>\n</div></body>');
    expect(addCredit(out, summary)).toBe(out);
    expect(addCredit(html, { title: 'Fișier', author: '', url: null })).toContain('Sursa: Fișier</div>');
  });
});
