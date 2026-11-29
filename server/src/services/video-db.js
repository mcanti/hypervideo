import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import initSqlJs from 'sql.js';
import { initTTSCacheTable } from './tts-cache.js';
import { acquireFileLease } from './file-lease.js';
import { videoChanges } from './video-events.js';

const dbPath = () => process.env.DB_PATH || '/app/server/data/www2video.db';
let sqlPromise;
let tail = Promise.resolve();

// A lease spans read-modify-write, including the atomic rename. sql.js exports
// entire database images, so serializing just the writes is insufficient.
export async function getDb() {
  let release;
  const previous = tail;
  tail = new Promise(resolve => { release = resolve; });
  await previous;
  let db, releaseFile;
  try {
    releaseFile = await acquireFileLease(dbPath());
    sqlPromise ||= initSqlJs();
    const SQL = await sqlPromise;
    let bytes;
    try { bytes = await fs.readFile(dbPath()); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    db = bytes ? new SQL.Database(bytes) : new SQL.Database();
    db.run(`CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY, prompt TEXT NOT NULL, status TEXT DEFAULT 'generating', progress TEXT DEFAULT '{}',
      quality TEXT DEFAULT 'draft', composition_path TEXT, render_path TEXT, tts_path TEXT, image_paths TEXT,
      source_url TEXT, brand_colors TEXT, error TEXT, created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )`);
    for (const sql of ["ALTER TABLE videos ADD COLUMN progress TEXT DEFAULT '{}'", "ALTER TABLE videos ADD COLUMN debug_info TEXT DEFAULT '{}'", "ALTER TABLE videos ADD COLUMN tts_text TEXT DEFAULT ''", "ALTER TABLE videos ADD COLUMN tts_voice TEXT DEFAULT 'Kore'", "ALTER TABLE videos ADD COLUMN logo_path TEXT DEFAULT ''", "ALTER TABLE videos ADD COLUMN updated_at TEXT DEFAULT ''"]) {
      try { db.run(sql); } catch {}
    }
    initTTSCacheTable(db);
    const close = db.close.bind(db);
    let closed = false;
    db.close = () => { if (!closed) { closed = true; try { close(); } finally { releaseFile(); release(); } } };
    // SQL failures must not strand the lease. Expected migration errors occur above.
    for (const method of ['run', 'prepare']) {
      const original = db[method].bind(db);
      db[method] = (...args) => { try { return original(...args); } catch (err) { db.close(); throw err; } };
    }
    return db;
  } catch (err) { try { db?.close(); } finally { releaseFile?.(); release(); } throw err; }
}

export async function saveAndClose(db) {
  const target = dbPath();
  const temp = `${target}.tmp.${randomUUID()}`;
  try {
    const buffer = Buffer.from(db.export());
    await fs.mkdir(path.dirname(target), { recursive:true });
    await fs.writeFile(temp, buffer, {flag:'wx'});
    await fs.rename(temp, target);
  } finally {
    try { await fs.rm(temp, {force:true}); } finally { db.close(); }
  }
  videoChanges.emit('saved');
}
