import { getDb, saveAndClose } from './video-db.js';

/** In-memory generation queues do not survive a server restart. */
export async function recoverInterruptedJobs() {
  const db = await getDb();
  try {
    db.run("UPDATE videos SET status = 'failed', error = ?, progress = ?, updated_at = datetime('now') WHERE status = 'generating'", [
      'Generarea a fost întreruptă de repornirea serverului. Creează o nouă versiune pentru a încerca din nou.',
      JSON.stringify({step:'failed',message:'Generare întreruptă de repornirea serverului.',pct:0}),
    ]);
    db.run("UPDATE videos SET status = 'composition_ready', error = NULL, progress = ?, updated_at = datetime('now') WHERE status = 'rendering' AND composition_path IS NOT NULL AND composition_path != ''", [
      JSON.stringify({step:'composition_ready',message:'Randarea a fost întreruptă; poate fi reluată.',pct:45}),
    ]);
    db.run("UPDATE videos SET status = 'failed', error = ?, progress = ?, updated_at = datetime('now') WHERE status = 'rendering'", [
      'Randarea a fost întreruptă și compoziția nu este disponibilă.',
      JSON.stringify({step:'failed',message:'Randare întreruptă.',pct:0}),
    ]);
    await saveAndClose(db);
  } catch (err) { db.close(); throw err; }
}
