import { Router } from 'express';
import { getDb, saveAndClose } from '../services/video-db.js';
import { studioRead } from '../services/studio-store.js';

const router = Router();

router.get('/history', async (req, res) => {
  let db;
  try {
    db = await getDb();
    const stmt = db.prepare('SELECT id, prompt, status, quality, source_url, error, created_at FROM videos ORDER BY created_at DESC LIMIT 50');
    const rows = [];
    try { while (stmt.step()) rows.push(stmt.getAsObject()); } finally { stmt.free(); }
    res.json(rows);
  } catch (err) { res.status(500).json({error:err.message}); }
  finally { db?.close(); }
});

// Kept for standalone legacy router consumers; the main video route owns files.
router.delete('/video/:id', async (req, res) => {
  let db;
  try {
    if (await studioRead(data => data.versions.some(v => v.videoId === req.params.id))) return res.status(409).json({error:'This video belongs to a saved project version.'});
    db = await getDb();
    db.run('DELETE FROM videos WHERE id = ?', [req.params.id]);
    await saveAndClose(db); db = null;
    res.json({ok:true});
  } catch (err) { res.status(500).json({error:err.message}); }
  finally { db?.close(); }
});

router.post('/video/:id/re-render', async (req, res) => {
  let db;
  try {
    db = await getDb();
    const stmt = db.prepare('SELECT * FROM videos WHERE id = ?');
    stmt.bind([req.params.id]);
    let video = null;
    if (stmt.step()) video = stmt.getAsObject();
    stmt.free();
    if (!video) return res.status(404).json({error:'Not found'});
    const newId = crypto.randomUUID();
    const newPrompt = req.body.prompt || video.prompt;
    db.run("INSERT INTO videos (id, prompt, status, source_url, brand_colors) VALUES (?, ?, 'generating', ?, ?)", [newId, newPrompt, video.source_url, video.brand_colors]);
    await saveAndClose(db); db = null;
    const { generateInBackground } = await import('./video.js');
    generateInBackground(newId, newPrompt, {sourceUrl:video.source_url || ''});
    res.status(202).json({videoId:newId,status:'generating'});
  } catch (err) { res.status(500).json({error:err.message}); }
  finally { db?.close(); }
});

export default router;
