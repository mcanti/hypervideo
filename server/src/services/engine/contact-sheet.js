/** Many pictures in one image, so the model can look at them cheaply. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const CELL = 256, COLUMNS = 6;

const run = (args) => new Promise((resolve, reject) => execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { timeout: 60000 },
  (err, _stdout, stderr) => err ? reject(new Error(String(stderr || err.message).slice(-300))) : resolve()));

export const sheetColumns = count => Math.min(COLUMNS, count);

/**
 * `files` are `{ file, video }`. Returns a JPEG buffer with them in reading
 * order, `sheetColumns(n)` to a row. A video is shown by an early frame.
 */
export async function contactSheet(files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sheet-'));
  try {
    // One normalised tile at a time: a file that cannot be read leaves a grey cell.
    for (const [index, { file, video }] of files.entries()) {
      const target = path.join(dir, `t${String(index).padStart(3, '0')}.png`);
      const filter = `scale=${CELL}:${CELL}:force_original_aspect_ratio=decrease,pad=${CELL}:${CELL}:(ow-iw)/2:(oh-ih)/2:color=0x808080,pad=${CELL + 8}:${CELL + 8}:4:4:color=white,format=rgb24`;
      try {
        try { await run([...(video ? ['-ss', '0.5'] : []), '-i', file, '-frames:v', '1', '-vf', filter, target]); await fs.access(target); }
        catch { await run(['-i', file, '-frames:v', '1', '-vf', filter, target]); await fs.access(target); }
      } catch { await run(['-f', 'lavfi', '-i', `color=c=0x808080:s=${CELL + 8}x${CELL + 8}`, '-frames:v', '1', target]); }
    }
    const columns = sheetColumns(files.length), output = path.join(dir, 'sheet.jpg');
    await run(['-framerate', '1', '-i', path.join(dir, 't%03d.png'), '-vf', `tile=${columns}x${Math.ceil(files.length / columns)}:color=white`, '-frames:v', '1', '-q:v', '4', output]);
    return await fs.readFile(output);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

/** "row 1: a, b; row 2: c" for the pictures of a sheet. */
export const sheetOrder = labels => Array.from({ length: Math.ceil(labels.length / sheetColumns(labels.length)) }, (_, row) =>
  `row ${row + 1}: ${labels.slice(row * sheetColumns(labels.length), (row + 1) * sheetColumns(labels.length)).join(', ')}`).join('; ');
