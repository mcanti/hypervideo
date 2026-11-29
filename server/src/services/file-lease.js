import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

/** OS-held advisory lock. The helper's pipe closes when its parent dies, so
 * locks cannot remain stale after a crash. All DB writers must use this lease. */
export async function acquireFileLease(databasePath) {
  await fs.mkdir(path.dirname(databasePath), {recursive:true});
  const child = spawn('flock', ['--exclusive','--timeout','30',`${databasePath}.lock`,'sh','-c','printf "locked\\n"; cat >/dev/null'], {stdio:['pipe','pipe','pipe']});
  let stderr = '', released = false;
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  child.stdin.on('error', () => {});
  await new Promise((resolve, reject) => {
    let settled = false, stdout = '';
    child.once('error', err => { if (!settled) { settled = true; reject(new Error(`Database lock unavailable: ${err.message}. Install util-linux flock.`)); } });
    child.once('exit', code => { if (!settled) { settled = true; reject(new Error(`Database lock unavailable (${code}): ${stderr.trim() || 'timed out'}`)); } });
    child.stdout.on('data', chunk => { stdout += chunk; if (!settled && stdout.includes('\n')) { settled = true; resolve(); } });
  });
  return () => { if (!released) { released = true; child.stdin.end(); } };
}
