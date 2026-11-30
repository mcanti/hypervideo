import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, stat } from 'node:fs/promises';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/align-narration.py');

/** Align actual speech; no guessed timestamps are returned on failure. */
/** Without a `language`, the worker recognises it from the audio. */
export async function alignNarration({ audioPath, transcript, language }) {
  if (typeof audioPath !== 'string' || !audioPath || typeof transcript !== 'string' || !transcript.trim() || transcript.length > 30000 || (language !== undefined && !/^[a-z]{2,3}$/.test(language))) {
    throw new Error('Invalid audio, transcript or language.');
  }
  if (process.env.WHISPERX_URL) {
    const bytes = await stat(audioPath);
    if (!bytes.isFile() || !bytes.size || bytes.size > 100 * 1024 * 1024) throw new Error('Audio is empty or exceeds the alignment size limit.');
    const audio = await readFile(audioPath);
    let response;
    try {
      response = await fetch(new URL('/align', process.env.WHISPERX_URL), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audio: audio.toString('base64'), transcript, language }),
        signal: AbortSignal.timeout(600000),
      });
    } catch (err) { throw new Error(`Alignment worker unavailable: ${err.message}`); }
    let result;
    try { result = await response.json(); } catch { throw new Error('Invalid response from alignment worker.'); }
    if (!response.ok) throw new Error(result.error || `Alignment worker returned HTTP ${response.status}.`);
    if (!Array.isArray(result.words) || !result.words.length) throw new Error('No words could be aligned.');
    return result.words;
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.WHISPERX_PYTHON || 'python3', [script], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 300000);
    child.stdout.on('data', chunk => { stdout += chunk; if (stdout.length > 5_000_000) child.kill('SIGKILL'); });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
    child.on('error', err => { clearTimeout(timer); reject(new Error(`Alignment unavailable: ${err.message}`)); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(timedOut ? 'Alignment timed out.' : `Alignment unavailable: ${stderr.trim().slice(-500) || 'worker failed'}`));
      try {
        const result = JSON.parse(stdout);
        if (!Array.isArray(result.words) || !result.words.length) throw new Error('No words could be aligned.');
        resolve(result.words);
      } catch (err) { reject(new Error(`Alignment failed: ${err.message}`)); }
    });
    child.stdin.on('error', () => {});
    // The script run in place of the worker cannot recognise the language.
    child.stdin.end(JSON.stringify({ audioPath, transcript, language: language || 'ro' }));
  });
}
