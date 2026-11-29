import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Only Gemini is replaced; yt-dlp is a stand-in script and ffmpeg is real.
const analyze = vi.fn();
vi.mock('./source-video.js', async original => ({ ...await original(), analyzeVideo: (...args) => analyze(...args) }));
const { prepareSummary, summaryPrompt, addCredit } = await import('./source-summary.js');
const { probeSource, downloadSource, videoFacts } = await import('./source-footage.js');
const { studioWrite, studioRead, assetFile } = await import('./studio-store.js');

const URL_ = 'https://www.youtube.com/watch?v=PmkWP0muTqI', projectId = '11111111-1111-4111-8111-111111111111';
let dir, sample, log, previous;
const calls = async () => (await fs.readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line));

beforeAll(async () => {
  previous = { STUDIO_DIR: process.env.STUDIO_DIR, YTDLP_PATH: process.env.YTDLP_PATH };
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'summary-'));
  process.env.STUDIO_DIR = path.join(dir, 'studio');
  sample = path.join(dir, 'sample.mp4'); log = path.join(dir, 'calls.log');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=25:duration=40', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', sample]);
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
  await fs.rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  delete process.env.FAKE_YTDLP_ERROR; delete process.env.FAKE_DURATION;
  await fs.rm(log, { force: true });
  analyze.mockReset();
  analyze.mockResolvedValue({ title: 'alt titlu', author: '', summary: 'Rezumat.', tokens: 5, moments: [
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
