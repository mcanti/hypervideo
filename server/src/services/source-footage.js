/**
 * The pictures of a source video: it is fetched with yt-dlp (picture only, at
 * most 720p), the chosen moments are cut with ffmpeg and the download is
 * deleted. Only YouTube addresses reach yt-dlp.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { findVideoLink } from './source-video.js';

export const MAX_SOURCE_SECONDS = 3600;
const MAX_DOWNLOAD = '500M';
const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });

const run = (command, args, timeout) => new Promise((resolve, reject) => {
  execFile(command, args, { timeout, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
    if (err) reject(Object.assign(err, { output: `${stderr || ''}`.trim() }));
    else resolve(String(stdout));
  });
});

const UPLOAD_INSTEAD = 'Poți încărca fișierul video în „Materiale”, apoi cere un sumar al lui cu @.';
function explain(err) {
  if (err.code === 'ENOENT') return 'yt-dlp nu este instalat pe server (reconstruiește imaginea Docker).';
  const output = err.output || err.message;
  if (/sign in to confirm|not a bot|login required|cookies/i.test(output)) return `YouTube blochează descărcarea de pe acest server. ${UPLOAD_INSTEAD}`;
  if (/private video|video unavailable|removed|members-only|age/i.test(output)) return `Videoclipul nu este disponibil public. ${UPLOAD_INSTEAD}`;
  if (err.killed) return 'Descărcarea videoclipului a durat prea mult.';
  const last = output.split('\n').filter(line => line.startsWith('ERROR')).at(-1) || output.slice(-300);
  return `Videoclipul nu a putut fi descărcat: ${last.slice(0, 300)} Dacă problema persistă, actualizează yt-dlp. ${UPLOAD_INSTEAD}`;
}

async function ytdlp(args, url, timeout) {
  const link = findVideoLink(url);
  if (!link || link.url !== url) throw problem(400, 'Doar linkuri video YouTube sunt acceptate.');
  const cookies = process.env.YTDLP_COOKIES_FILE;
  try {
    return await run(process.env.YTDLP_PATH || 'yt-dlp', ['--ignore-config', '--no-playlist', '--no-progress', '--js-runtimes', 'node',
      ...(cookies ? ['--cookies', cookies] : []), ...args, '--', url], timeout);
  } catch (err) { throw problem(502, explain(err)); }
}

/** Title, channel and length, checked before any time is spent on the video. */
export async function probeSource(url) {
  const output = await ytdlp(['--skip-download', '--dump-single-json', '--no-warnings'], url, 120_000);
  let info;
  try { info = JSON.parse(output); } catch { throw problem(502, 'Informațiile videoclipului nu au putut fi citite.'); }
  if (info.is_live || info.live_status === 'is_live' || info.live_status === 'is_upcoming') throw problem(400, 'Transmisiunile în direct nu pot fi rezumate.');
  const duration = Number(info.duration);
  if (!(duration > 0)) throw problem(400, 'Durata videoclipului nu este cunoscută.');
  if (duration > MAX_SOURCE_SECONDS) throw problem(400, `Videoclipul depășește ${MAX_SOURCE_SECONDS / 60} de minute.`);
  return { title: String(info.title || '').slice(0, 200), author: String(info.channel || info.uploader || '').slice(0, 120), duration };
}

export async function downloadSource(url, dir) {
  await ytdlp(['-f', 'bv*[height<=720][vcodec^=avc1]/bv*[height<=720]/b[height<=720]', '--max-filesize', MAX_DOWNLOAD, '-o', path.join(dir, 'source.%(ext)s')], url, 900_000);
  const file = (await fs.readdir(dir)).find(name => /^source\.(mp4|webm|mkv)$/.test(name));
  if (!file) throw problem(502, `Descărcarea nu a produs un fișier (limita este ${MAX_DOWNLOAD}B). ${UPLOAD_INSTEAD}`);
  return path.join(dir, file);
}

/** Length and picture size of a local video. */
export async function videoFacts(file) {
  const output = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file], 60_000)
    .catch(() => { throw problem(400, 'Fișierul video nu poate fi citit.'); });
  const data = JSON.parse(output), stream = data.streams?.[0], duration = Number(data.format?.duration);
  if (!stream?.width || !(duration > 0)) throw problem(400, 'Fișierul nu conține o imagine video.');
  return { duration, width: stream.width, height: stream.height };
}

// Even dimensions, never larger than 1280 on the long side.
const SCALE = "scale='if(gte(iw,ih),min(1280,iw),-2)':'if(gte(iw,ih),-2,min(1280,ih))'";
const ffmpeg = args => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], 180_000)
  .catch(err => { throw problem(502, `Secvența nu a putut fi decupată: ${(err.output || err.message).slice(-300)}`); });

/** A silent H.264 clip with a key frame every second, so it can be sought exactly. */
export const cutClip = (source, start, seconds, target) => ffmpeg(['-ss', String(start), '-i', source, '-t', String(seconds), '-an', '-vf', `${SCALE},fps=30`,
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', target]);

export const grabFrame = (source, at, target) => ffmpeg(['-ss', String(at), '-i', source, '-frames:v', '1', '-vf', SCALE, '-q:v', '3', target]);
