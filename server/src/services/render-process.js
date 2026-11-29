/**
 * Run the render command and follow its progress. A render may take an hour on
 * a CPU, so it is stopped only when it no longer advances.
 */
import { spawn } from 'node:child_process';

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const MINUTE = 60_000;

/** The last `45%  Streaming frame 3/300` line of a piece of output. */
export function parseProgress(text) {
  const match = [...text.replace(ANSI, '').matchAll(/(\d{1,3})%[ \t]+([^\r\n]+)/g)].at(-1);
  return match ? { percent: Math.min(100, Number(match[1])), step: match[2].trim() } : null;
}

export function runWithProgress(command, args, { onProgress, stallMs = 20 * MINUTE, maxMs = 240 * MINUTE } = {}) {
  return new Promise((resolve, reject) => {
    // Its own process group, so stopping it also stops the browsers it started.
    const child = spawn(command, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', stopped = null, stall = null, last = '';
    const stop = reason => {
      stopped = reason;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    };
    const limit = setTimeout(() => stop(`Randarea a depășit limita de ${Math.round(maxMs / MINUTE)} de minute și a fost oprită.`), maxMs);
    const listen = chunk => {
      const text = chunk.toString();
      output = (output + text).slice(-20_000);
      const progress = parseProgress(text);
      if (!progress) return;
      onProgress?.(progress);
      // Before the first frame it may be waiting for another render to finish.
      if (progress.step !== last && (stall || /frame \d+\/\d+/i.test(progress.step))) {
        clearTimeout(stall);
        stall = setTimeout(() => stop(`Randarea nu a mai avansat de ${Math.round(stallMs / MINUTE)} de minute și a fost oprită.`), stallMs);
      }
      last = progress.step;
    };
    child.stdout.on('data', listen);
    child.stderr.on('data', listen);
    const done = () => { clearTimeout(limit); clearTimeout(stall); };
    child.on('error', err => { done(); reject(err); });
    child.on('close', code => {
      done();
      // The real failure is at the end of the output.
      if (!stopped && code === 0) resolve();
      else reject(new Error(stopped || output.replace(ANSI, '').trim().slice(-1500) || `Randarea s-a oprit cu codul ${code}.`));
    });
  });
}
