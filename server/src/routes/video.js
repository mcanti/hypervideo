import { Router } from 'express';
import { createEngine, HyperFramesEngine } from '../services/hyperframes.js';
import { normalizeCompositionDuration, readCompositionDuration } from '../services/composition-duration.js';
import { composeFromPrompt, extractDesignTokens, generateTTS, generateSubtitles } from '../services/composer.js';
import { fetchRenderedDOM, extractBrandTokens } from '../services/website-scraper.js';
import { getCachedTTS, cacheTTS } from '../services/tts-cache.js';
import { rateLimitGenerate, acquireSlot, finishGeneration } from '../middleware/rateLimit.js';
import { getEnabledProviders, searchStockVideos, searchAllProviders } from '../services/stock-video.js';
import path from 'path';
import fs from 'fs/promises';
import { existsSync, openSync, readSync, closeSync } from 'fs';
import { getDb, saveAndClose } from '../services/video-db.js';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { createPipelineVersion, getPipelineVersion, discardPipelineVersion, materializeVersionAssets, resolveMentions } from '../services/version-pipeline.js';
import { projectDir, studioRead, studioRoot } from '../services/studio-store.js';
import { adjustComposition } from '../services/composition-adjust.js';

const router = Router();

const PROJECTS_DIR = process.env.PROJECTS_DIR || path.resolve('/app/server/data', 'projects');

function queryOne(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  let row = null;
  if (stmt.step()) row = stmt.getAsObject();
  stmt.free();
  return row;
}

async function updateProgress(videoId, step, message, pct) {
  const progress = JSON.stringify({ step, message, pct });
  try {
    const db = await getDb();
    db.run('UPDATE videos SET progress = ?, updated_at = datetime(\'now\') WHERE id = ?', [progress, videoId]);
    await saveAndClose(db);
  } catch {}
}

// Keep the reservation for the entire background operation, not merely for the
// HTTP request that starts it. Queued jobs retain their durable video record.
async function runQueued(videoId, operation) {
  const markFailed = async err => {
    try {
      const db = await getDb();
      db.run("UPDATE videos SET status = 'failed', error = ?, progress = ?, updated_at = datetime('now') WHERE id = ?", [err.message, JSON.stringify({step:'failed',message:err.message,pct:0}), videoId]);
      await saveAndClose(db);
    } catch (dbError) { console.error('[queue] Unable to mark failed job:', dbError.message); }
  };
  try {
    await acquireSlot();
  } catch (err) {
    await markFailed(err);
    return;
  }
  try { await operation(); }
  catch (err) { await markFailed(err); }
  finally { finishGeneration(); }
}

async function updateDebug(videoId, info) {
  try {
    const db = await getDb();
    // Read existing debug_info and merge (use prepare, not exec — exec ignores params)
    let existing = {};
    try {
      const stmt = db.prepare('SELECT debug_info FROM videos WHERE id = ?');
      stmt.bind([videoId]);
      if (stmt.step()) {
        existing = JSON.parse(stmt.getAsObject().debug_info || '{}');
      }
      stmt.free();
    } catch (e) {
      console.error('[updateDebug] read error:', e.message);
    }
    const merged = { ...existing, ...info, _updated: new Date().toISOString() };
    db.run('UPDATE videos SET debug_info = ?, updated_at = datetime(\'now\') WHERE id = ?', [JSON.stringify(merged), videoId]);
    await saveAndClose(db);
  } catch (e) {
    console.error('[updateDebug] error:', e.message);
  }
}

/**
 * Read WAV file header to get the actual audio duration in seconds
 * Works with standard 44-byte WAV header (PCM, any sample rate/channels/bps)
 */
function getWavDuration(wavPath) {
  const header = Buffer.alloc(44);
  const fd = openSync(wavPath, 'r');
  readSync(fd, header, 0, 44, 0);
  closeSync(fd);
  const sampleRate = header.readUInt32LE(24);
  const bitsPerSample = header.readUInt16LE(34);
  const numChannels = header.readUInt16LE(22);
  const dataSize = header.readUInt32LE(40);
  const bytesPerSample = bitsPerSample / 8;
  const numSamples = dataSize / (bytesPerSample * numChannels);
  return numSamples / sampleRate;
}

// POST /api/video/generate
router.post('/prompt-assist', async (req, res) => {
  const { prompt, audience = '', style = '', goal = '', duration = 10, language = 'ro' } = req.body || {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12000) {
    return res.status(400).json({ error: 'A prompt of up to 12000 characters is required.' });
  }
  if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: 'GEMINI_API_KEY is not configured.' });
  try {
    const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: 'gemini-3.5-flash' });
    const result = await model.generateContent(`You are a video creative director. Rewrite the user's idea into a clear, actionable brief for an animated video composition. Preserve their intent and language, avoid inventing factual claims, and specify visual direction, scene progression, on-screen text, motion and ending. Preserve every asset reference of the form @[name](id) exactly as written, including its ID. Return only the improved brief, no markdown fences.\nLanguage: ${language === 'en' ? 'English' : 'Romanian'}\nDuration: ${Math.min(120, Math.max(1, Number(duration) || 10))} seconds\nAudience: ${String(audience).slice(0, 500)}\nVisual style: ${String(style).slice(0, 500)}\nGoal: ${String(goal).slice(0, 500)}\nIdea: ${prompt}`);
    const suggestion = result.response.text().trim();
    const mentions = [...prompt.matchAll(/@\[[^\]]+\]\([0-9a-f-]{36}\)/gi)].map(match => match[0]);
    if (mentions.some(mention => !suggestion.includes(mention))) return res.status(502).json({ error: 'The assistant changed a media reference. Please try again.' });
    res.json({ prompt: suggestion });
  } catch (err) {
    console.error('[prompt-assist]', err.message);
    res.status(502).json({ error: 'Prompt assistant is unavailable. Please try again.' });
  }
});

router.post('/storyboard', async (req, res) => {
  const { prompt, duration = 10 } = req.body || {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12000) return res.status(400).json({error:'A valid brief is required.'});
  if (!process.env.GEMINI_API_KEY) return res.status(503).json({error:'GEMINI_API_KEY is not configured.'});
  try {
    const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({model:'gemini-3.5-flash'});
    const result = await model.generateContent(`Create a concise storyboard for a ${Math.min(120,Math.max(1,Number(duration)||10))}-second HyperFrames composition from this brief. Preserve any asset mentions @[name](id) exactly. Return JSON only: an array of 1 to 8 objects with "title", "description", and "duration" in seconds. Use the language of the brief. The durations should add up to the total. Brief:\n${prompt}`);
    const raw = result.response.text().trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length || parsed.length > 8 || parsed.some(scene => typeof scene.title !== 'string' || typeof scene.description !== 'string' || !Number.isFinite(Number(scene.duration)) || Number(scene.duration) <= 0)) throw new Error('Invalid storyboard');
    res.json({scenes:parsed.map(scene => ({title:scene.title.slice(0,200),description:scene.description.slice(0,2000),duration:Number(scene.duration)}))});
  } catch (err) { console.error('[storyboard]',err.message); res.status(502).json({error:'Storyboard unavailable. Please try again.'}); }
});

router.post('/generate', rateLimitGenerate, async (req, res) => {
  let pendingVersion = null;
  try {
    const { prompt, options = {} } = req.body;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 100000 || !options || typeof options !== 'object' || Array.isArray(options)) {
      return res.status(400).json({ error: 'Prompt is required' });
    }
    if (options.mediaUrls !== undefined && (!Array.isArray(options.mediaUrls) || options.mediaUrls.length > 10 || options.mediaUrls.some(value => {
      try { return typeof value !== 'string' || value.length > 2048 || !['http:', 'https:'].includes(new URL(value).protocol); } catch { return true; }
    }))) return res.status(400).json({ error: 'mediaUrls must contain at most 10 valid HTTP(S) URLs.' });

    const videoId = crypto.randomUUID();
    const quality = options.quality || 'draft';
    const duration = Math.min(Math.max(parseInt(options.duration) || 10, 1), 120);
    const audioPrompt = options.audioPrompt || '';
    const sourceUrl = options.sourceUrl || '';
    const initialProgress = JSON.stringify({ step: 'queued', message: 'In queue...', pct: 0 });

    const voiceName = options.voiceName || 'Kore';
    let version = null;
    if (options.projectId) {
      version = await createPipelineVersion({ projectId: options.projectId, videoId, prompt, settings: { ...options, duration }, assetIds: options.assetIds || [] });
      pendingVersion = version;
    } else if (options.assetIds?.length) {
      return res.status(400).json({ error: 'A project is required for assets.' });
    }

    const db = await getDb();

    if (sourceUrl) {
      db.run(`INSERT INTO videos (id, prompt, quality, status, source_url, progress, tts_voice) VALUES (?, ?, ?, 'generating', ?, ?, ?)`,
        [videoId, prompt, quality, sourceUrl, initialProgress, voiceName]);
    } else {
      db.run(`INSERT INTO videos (id, prompt, quality, status, progress, tts_voice) VALUES (?, ?, ?, 'generating', ?, ?)`,
        [videoId, prompt, quality, initialProgress, voiceName]);
    }
    await saveAndClose(db);
    pendingVersion = null;

    void runQueued(videoId, () => generateInBackground(videoId, prompt, { ...options, duration, audioPrompt, sourceUrl, tts_voice: voiceName, version }));

    res.status(202).json({
      videoId,
      ...(version ? { versionId: version.id } : {}),
      status: 'generating',
      progress: { step: 'queued', message: 'In queue...', pct: 0 },
    });
  } catch (err) {
    if (pendingVersion) await discardPipelineVersion(pendingVersion).catch(() => {});
    console.error('[generate] error:', err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Adjust creates a new version and workspace; the parent composition is never changed.
router.post('/:id/adjust', rateLimitGenerate, async (req, res) => {
  let pendingVersion = null;
  try {
    const { projectId, parentVersionId, instruction, assetIds = [] } = req.body || {};
    if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 100000) return res.status(400).json({ error: 'An adjustment instruction is required.' });
    const parentVersion = await getPipelineVersion(projectId, parentVersionId);
    if (!parentVersion || parentVersion.videoId !== req.params.id) return res.status(404).json({ error: 'Parent version not found.' });
    const db = await getDb();
    const parent = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    db.close();
    if (!parent || !['ready', 'composition_ready'].includes(parent.status) || !parent.composition_path) return res.status(409).json({ error: 'Parent composition is not ready.' });
    try { await fs.access(path.join(parent.composition_path, 'index.html')); }
    catch { return res.status(409).json({ error: 'Parent composition is missing.' }); }
    const videoId = crypto.randomUUID();
    const version = await createPipelineVersion({ projectId, videoId, parentId: parentVersionId, prompt: parentVersion.prompt, instruction: instruction.trim(), settings: parentVersion.settings, assetIds });
    pendingVersion = version;
    const childDb = await getDb();
    const initialProgress = JSON.stringify({ step:'queued', message:'In queue...', pct:0 });
    childDb.run(`INSERT INTO videos (id, prompt, quality, status, source_url, progress, tts_text, tts_voice) VALUES (?, ?, ?, 'generating', ?, ?, ?, ?)`, [videoId, parentVersion.prompt, parent.quality || 'draft', parent.source_url || '', initialProgress, parent.tts_text || '', parent.tts_voice || 'Kore']);
    await saveAndClose(childDb);
    pendingVersion = null;
    void runQueued(videoId, () => adjustInBackground(videoId, parent, parentVersion, version));
    res.status(202).json({ videoId, versionId:version.id, status:'generating', progress:{ step:'queued', message:'In queue...', pct:0 } });
  } catch (err) {
    if (pendingVersion) await discardPipelineVersion(pendingVersion).catch(() => {});
    res.status(err.status || 500).json({ error: err.message });
  }
});

async function adjustInBackground(videoId, parent, parentVersion, version) {
  const workDir = path.join(projectDir(version.projectId), 'versions', version.id, 'composition');
  try {
    await updateProgress(videoId, 'initializing', 'Se pregătește o versiune nouă...', 5);
    await fs.mkdir(path.dirname(workDir), {recursive:true});
    await fs.cp(parent.composition_path, workDir, {recursive:true, errorOnExist:true});
    const assets = await materializeVersionAssets(version, workDir);
    const original = await fs.readFile(path.join(workDir, 'index.html'), 'utf8');
    await updateProgress(videoId, 'generating_composition', 'Se aplică ajustarea...', 15);
    const revised = await adjustComposition({ html: original, prompt: resolveMentions(parentVersion.prompt, assets), instruction: resolveMentions(version.instruction, assets), assets });
    await fs.writeFile(path.join(workDir, 'index.html'), normalizeCompositionDuration(revised, undefined, readCompositionDuration(original)), 'utf8');
    const engine = new HyperFramesEngine(workDir);
    const lint = await engine.lint();
    await updateDebug(videoId, { lint, parentVideoId:parent.id, parentVersionId:parentVersion.id });
    const db = await getDb();
    const progress = JSON.stringify({ step:'composition_ready', message:'Versiune pregătită pentru previzualizare', pct:45 });
    const parentTts = parent.tts_path ? path.relative(parent.composition_path, parent.tts_path) : null;
    const ttsPath = parentTts && !parentTts.startsWith('..') && !path.isAbsolute(parentTts) ? path.join(workDir, parentTts) : null;
    db.run("UPDATE videos SET status = 'composition_ready', composition_path = ?, tts_path = ?, progress = ?, updated_at = datetime('now') WHERE id = ?", [workDir, ttsPath, progress, videoId]);
    await saveAndClose(db);
  } catch (err) {
    try {
      const db = await getDb();
      db.run("UPDATE videos SET status = 'failed', error = ?, progress = ?, updated_at = datetime('now') WHERE id = ?", [err.message, JSON.stringify({step:'failed', message:err.message, pct:0}), videoId]);
      await saveAndClose(db);
    } catch {}
  }
}

// GET /api/video/:id/status
router.get('/:id/status', async (req, res) => {
  try {
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    db.close();

    if (!video) {
      return res.status(404).json({ error: 'Video not found' });
    }

    let progress = { step: video.status, message: '', pct: 0 };
    try { progress = JSON.parse(video.progress || '{}'); } catch {}

    let debugInfo = null;
    try { debugInfo = JSON.parse(video.debug_info || '{}'); } catch {}

    res.json({
      videoId: video.id,
      status: video.status,
      progress,
      debugInfo,
      prompt: video.prompt,
      tts_text: video.tts_text || '',
      tts_voice: video.tts_voice || 'Kore',
      previewUrl: (video.status === 'composition_ready' || video.status === 'ready')
        ? `/api/video/${video.id}/preview` : null,
      compositionUrl: (video.status === 'composition_ready' || video.status === 'ready')
        ? `/api/video/${video.id}/composition` : null,
      downloadUrl: video.status === 'ready' ? `/api/video/${video.id}/download` : null,
      error: video.error,
      createdAt: video.created_at,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/video/:id/preview — serves composition HTML
// Works for both composition_ready (preview) and ready (preview/done)
router.get('/:id/preview', async (req, res) => {
  try {
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    db.close();

    if (!video) return res.status(404).json({ error: 'Not found' });
    if (video.status !== 'composition_ready' && video.status !== 'ready') {
      return res.status(400).json({ error: 'Preview not available yet' });
    }
    if (!video.composition_path) return res.status(400).json({ error: 'No composition path' });

    const htmlPath = path.join(video.composition_path, 'index.html');
    let html = normalizeCompositionDuration(await fs.readFile(htmlPath, 'utf-8'));

    // Inject preview player script to auto-play the GSAP timeline
    const previewScript = `
<script>
(function() {
  // The root's declared duration is authoritative even when the GSAP
  // timeline contains an animation that runs longer than the video.
  var checkTimeline = setInterval(function() {
    var root = document.querySelector('[data-composition-id]');
    var id = root && root.getAttribute('data-composition-id');
    if (id && window.__timelines && window.__timelines[id]) {
      clearInterval(checkTimeline);
      var tl = window.__timelines[id];
      var duration = Number(root.getAttribute('data-duration'));
      var restarting = false;
      tl.eventCallback('onUpdate', function() {
        if (!restarting && duration > 0 && this.time() >= duration && this.duration() > duration) {
          restarting = true;
          this.restart();
          restarting = false;
        }
      });
      tl.play();
      tl.eventCallback("onComplete", function() {
        this.restart();
      });
    }
  }, 100);
})();
</script>
</body>`;

    html = html.replace('</body>', previewScript);

    res.set('Content-Type', 'text/html');
    res.send(html);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/video/:id/composition — serves raw composition HTML (no injected preview script)
// Used by <hyperframes-player> which has its own timeline discovery
router.get('/:id/composition', async (req, res) => {
  try {
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    db.close();

    if (!video) return res.status(404).json({ error: 'Not found' });
    if (video.status !== 'composition_ready' && video.status !== 'ready') {
      return res.status(400).json({ error: 'Composition not available yet' });
    }
    if (!video.composition_path) return res.status(400).json({ error: 'No composition path' });

    const htmlPath = path.join(video.composition_path, 'index.html');
    const html = normalizeCompositionDuration(await fs.readFile(htmlPath, 'utf-8'));

    res.set('Content-Type', 'text/html');
    res.send(html);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Serve only known media directories within the immutable composition workspace.
router.get('/:id/:folder/:file', async (req, res, next) => {
  try {
    if (!['assets', 'media', 'audio', 'stock'].includes(req.params.folder)) return next();
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    db.close();

    if (!video || !video.composition_path) {
      return res.status(404).json({ error: 'Not found' });
    }

    const folderPath = path.resolve(video.composition_path, req.params.folder);
    const filePath = path.resolve(folderPath, req.params.file);
    if (!filePath.startsWith(folderPath + path.sep)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    res.sendFile(filePath, (err) => {
      if (err) res.status(404).json({ error: 'File not found' });
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/video/:id/render — trigger MP4 render from existing composition
// Starts render in background, returns immediately
router.post('/:id/render', async (req, res) => {
  try {
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    if (!video) { db.close(); return res.status(404).json({ error: 'Not found' }); }
    if (video.status !== 'composition_ready') {
      db.close();
      return res.status(400).json({ error: `Cannot render: current status is '${video.status}'. Expected 'composition_ready'.` });
    }
    if (!video.composition_path) { db.close(); return res.status(400).json({ error: 'No composition path' }); }

    const renderProgress = JSON.stringify({ step: 'rendering_video', message: '🎬 Se generează videoclipul...', pct: 50 });

    // The status check and transition share one database lease, so two render
    // requests cannot both start work for the same composition.
    db.run("UPDATE videos SET status = 'rendering', progress = ?, updated_at = datetime('now') WHERE id = ?", [renderProgress, video.id]);
    await saveAndClose(db);

    // Start render in background
    renderInBackground(video.id, video.composition_path, video.quality || 'draft');

    res.status(202).json({
      videoId: video.id,
      status: 'rendering',
      progress: { step: 'rendering_video', message: '🎬 Se generează videoclipul...', pct: 50 },
    });
  } catch (err) {
    console.error('[render] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Background render — takes existing composition and renders MP4
async function renderInBackground(videoId, compositionPath, quality) {
  try {
    const { HyperFramesEngine } = await import('../services/hyperframes.js');
    const engine = new HyperFramesEngine(compositionPath);

    await updateProgress(videoId, 'rendering_video', '🎬 Se generează videoclipul...', 50);

    const renderResult = await engine.render({ quality: quality || 'draft' });

    await updateProgress(videoId, 'finalizing', '📦 Se finalizează...', 95);

    let renderPath = renderResult.outputPath;
    if (renderResult.ok && path.resolve(compositionPath).startsWith(studioRoot() + path.sep)) {
      renderPath = path.join(path.dirname(compositionPath), 'render.mp4');
      await fs.copyFile(renderResult.outputPath, renderPath);
    }
    const db = await getDb();
    if (renderResult.ok) {
      let debugMerged = {};
      try {
        const s2 = db.prepare('SELECT debug_info FROM videos WHERE id = ?');
        s2.bind([videoId]);
        if (s2.step()) debugMerged = JSON.parse(s2.getAsObject().debug_info || '{}');
        s2.free();
      } catch {}
      debugMerged.render = { ok: true, path: renderPath };
      debugMerged._updated = new Date().toISOString();
      db.run('UPDATE videos SET debug_info = ? WHERE id = ?', [JSON.stringify(debugMerged), videoId]);
      const doneProgress = JSON.stringify({ step: 'ready', message: '✅ Video gata!', pct: 100 });
      db.run(`UPDATE videos SET status = 'ready', render_path = ?, progress = ?, updated_at = datetime('now') WHERE id = ?`,
        [renderPath, doneProgress, videoId]);
    } else {
      const failProgress = JSON.stringify({ step: 'failed', message: renderResult.error || 'Render failed', pct: 0 });
      db.run(`UPDATE videos SET status = 'failed', error = ?, progress = ?, updated_at = datetime('now') WHERE id = ?`,
        [renderResult.error || 'Render failed', failProgress, videoId]);
    }
    await saveAndClose(db);
  } catch (err) {
    try {
      const failProgress = JSON.stringify({ step: 'failed', message: err.message, pct: 0 });
      const db = await getDb();
      db.run(`UPDATE videos SET status = 'failed', error = ?, progress = ?, updated_at = datetime('now') WHERE id = ?`,
        [err.message, failProgress, videoId]);
      await saveAndClose(db);
    } catch {}
  }
}

// GET /api/video/:id/download
router.get('/:id/download', async (req, res) => {
  try {
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    db.close();

    if (!video) return res.status(404).json({ error: 'Not found' });
    if (video.status !== 'ready') return res.status(400).json({ error: 'Video not ready yet' });
    if (!video.render_path || !existsSync(video.render_path)) {
      return res.status(404).json({ error: 'Render file not found' });
    }

    res.download(video.render_path, `www2video-${video.id.slice(0, 8)}.mp4`);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/video/:id
router.delete('/:id', async (req, res) => {
  try {
    if (await studioRead(data => data.versions.some(version => version.videoId === req.params.id))) {
      return res.status(409).json({ error: 'This video belongs to a saved project version.' });
    }
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);

    if (!video) {
      db.close();
      return res.status(404).json({ error: 'Video not found' });
    }

    // Delete composition files from disk
    if (video.composition_path) {
      try {
        await fs.rm(video.composition_path, { recursive: true, force: true });
      } catch (e) {
        console.warn(`[delete] Could not remove composition_path: ${video.composition_path}`, e.message);
      }
    }

    // Delete render file from disk
    if (video.render_path) {
      try {
        await fs.rm(video.render_path, { force: true });
      } catch (e) {
        console.warn(`[delete] Could not remove render_path: ${video.render_path}`, e.message);
      }
    }

    // Delete TTS file from disk
    if (video.tts_path) {
      try {
        await fs.rm(video.tts_path, { force: true });
      } catch (e) {
        console.warn(`[delete] Could not remove tts_path: ${video.tts_path}`, e.message);
      }
    }

    // Delete from DB
    db.run('DELETE FROM videos WHERE id = ?', [req.params.id]);
    await saveAndClose(db);

    res.json({ ok: true });
  } catch (err) {
    console.error('[delete] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/video/tts
router.post('/tts', async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: 'Text is required' });

    const result = await generateTTS(text);
    if (result instanceof ArrayBuffer || result instanceof Buffer) {
      res.set('Content-Type', 'audio/mpeg');
      res.send(Buffer.from(result));
    } else {
      res.json({ text: result.text || result });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/video/subtitles
router.post('/subtitles', async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: 'Text is required' });

    const vtt = await generateSubtitles(text);
    res.set('Content-Type', 'text/vtt');
    res.send(vtt);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Background generation with detailed progress
async function generateInBackground(videoId, prompt, options) {
  try {
    const duration = options.duration || 10;
    let audioDuration = duration; // will be updated with real WAV duration if TTS is generated
    const audioPrompt = options.audioPrompt || '';

    // --- Website scraping (optional, when sourceUrl is provided) ---
    let brandColors = null;
    let brandFonts = null;
    let websiteName = null;
    let themeColor = null;
    let enrichedPrompt = prompt;
    let fetchedFaviconUrl = null;
    let fetchedGoogleFontsUrls = [];
    let logoBuffer = null;

    if (options.sourceUrl) {
      await updateProgress(videoId, 'fetching_website', '🌐 Se preia site-ul...', 1);
      let renderedHTML = '';
      try {
        renderedHTML = await fetchRenderedDOM(options.sourceUrl);
      } catch {
        try {
          const response = await fetch(options.sourceUrl, { signal: AbortSignal.timeout(10000) });
          renderedHTML = await response.text();
        } catch {}
      }

      await updateProgress(videoId, 'extracting_identity', '🎨 Se extrage identitatea vizuală...', 2);
      const tokens = extractBrandTokens(renderedHTML, options.sourceUrl);
      themeColor = tokens.themeColor || (tokens.colors.length > 0 ? tokens.colors[0] : null);
      brandColors = tokens.colors;
      brandFonts = tokens.fonts;
      fetchedFaviconUrl = tokens.faviconUrl;
      fetchedGoogleFontsUrls = tokens.googleFontsUrls || [];

      // Download site logo for later injection
      logoBuffer = null;
      if (tokens.logoUrl) {
        try {
          const logoResp = await fetch(tokens.logoUrl, { signal: AbortSignal.timeout(10000) });
          if (logoResp.ok) {
            logoBuffer = Buffer.from(await logoResp.arrayBuffer());
          }
        } catch (e) {
          console.warn('[generate] Could not download site logo:', e.message);
        }
      }

      if (tokens.title) {
        enrichedPrompt = `Create a promotional video for: ${tokens.title} (${options.sourceUrl})\n\n${enrichedPrompt}`;
      }
      if (tokens.description) {
        enrichedPrompt += `\n\nAbout: ${tokens.description}`;
      }
      websiteName = tokens.title || new URL(options.sourceUrl).hostname;

      // Save brand colors to DB immediately
      const dbBrand = await getDb();
      dbBrand.run('UPDATE videos SET brand_colors = ? WHERE id = ?', [JSON.stringify(tokens.colors), videoId]);
      await saveAndClose(dbBrand);
    }

    await updateProgress(videoId, 'initializing', '📁 Se pregătește proiectul...', 5);
    if (!options.version) await fs.mkdir(PROJECTS_DIR, { recursive: true });

    const workspace = options.version
      ? (() => { const workDir = path.join(projectDir(options.version.projectId), 'versions', options.version.id, 'composition'); return { workDir, engine: new HyperFramesEngine(workDir) }; })()
      : await createEngine(PROJECTS_DIR);
    const { engine, workDir } = workspace;
    await updateProgress(videoId, 'initialized', '📁 Proiect creat', 8);

    // Save site logo to disk
    let brandLogoPath = null;
    if (logoBuffer) {
      try {
        const assetsDir = path.join(workDir, 'assets');
        await fs.mkdir(assetsDir, { recursive: true });
        brandLogoPath = path.join(assetsDir, 'logo-site.png');
        await fs.writeFile(brandLogoPath, logoBuffer);
        console.log(`[generate] Site logo saved: ${brandLogoPath}`);
      } catch (e) {
        console.warn('[generate] Could not save site logo to disk:', e.message);
      }
    }

    // Download favicon to workDir for injection into composition
    let faviconPath = null;
    if (fetchedFaviconUrl) {
      try {
        const faviconResp = await fetch(fetchedFaviconUrl, { signal: AbortSignal.timeout(8000) });
        if (faviconResp.ok) {
          const faviconBuffer = Buffer.from(await faviconResp.arrayBuffer());
          faviconPath = path.join(workDir, 'favicon.ico');
          await fs.writeFile(faviconPath, faviconBuffer);
          console.log(`[generate] Favicon saved: ${faviconPath}`);
        }
      } catch (e) {
        console.warn('[generate] Could not download favicon:', e.message);
      }
    }

    await updateProgress(videoId, 'generating_composition', '🤖 Se generează conținutul video...', 10);
    await engine.init('blank');
    const projectAssets = options.version ? await materializeVersionAssets(options.version, workDir) : [];
    await updateProgress(videoId, 'composition_ai', '🤖 Conținut generat cu AI', 15);

    // ── Stock video search (optional) ──
    let stockVideos = [];
    if (options.useStockVideo) {
      await updateProgress(videoId, 'searching_stock', '🎬 Se caută videouri stock...', 12);
      try {
        const { findStockVideos } = await import('../services/stock-video.js');
        const stockDir = path.join(workDir, 'stock');
        const narrationForTerms = audioPrompt || '';
        const result = await findStockVideos(enrichedPrompt, narrationForTerms, {
          maxVideos: 3,
          download: true,
          downloadDir: stockDir,
        });
        stockVideos = result.videos;
        if (stockVideos.length > 0) {
          console.log(`[generate] Found ${stockVideos.length} stock videos for composition`);
          await updateDebug(videoId, { stock_videos_found: stockVideos.length, stock_terms: null });
        } else {
          console.log('[generate] No stock videos found, continuing without');
          await updateDebug(videoId, { stock_videos_found: 0 });
        }
      } catch (e) {
        console.warn('[generate] Stock video search failed (non-fatal):', e.message);
        await updateDebug(videoId, { stock_video_error: e.message });
      }
    }

    const compositionOptions = { ...options, duration };
    if (projectAssets.length) {
      compositionOptions.projectAssets = projectAssets;
      enrichedPrompt = resolveMentions(enrichedPrompt, projectAssets);
    }
    if (brandColors) compositionOptions.brandColors = brandColors;
    if (brandFonts) compositionOptions.brandFonts = brandFonts;
    if (websiteName) compositionOptions.websiteName = websiteName;
    if (themeColor) compositionOptions.themeColor = themeColor;
    if (brandLogoPath) compositionOptions.brandLogoRelPath = 'assets/logo-site.png';
    if (stockVideos.length > 0) compositionOptions.stockVideos = stockVideos;

    const html = await composeFromPrompt(enrichedPrompt, compositionOptions);
    await updateDebug(videoId, { composition_html: html.substring(0, 5000) });
    await updateProgress(videoId, 'composition_done', '✅ Conținut generat', 30);

    // Inject Google Fonts links and favicon into <head> before writing
    let injectedHtml = html;
    const headInjections = [];

    // Add Google Fonts <link> tags
    if (fetchedGoogleFontsUrls.length > 0) {
      for (const gfUrl of fetchedGoogleFontsUrls) {
        headInjections.push(`  <link href="${gfUrl}" rel="stylesheet">`);
      }
    }

    // Add favicon <link> if we downloaded it
    if (faviconPath) {
      headInjections.push('  <link rel="icon" href="favicon.ico">');
    }

    if (headInjections.length > 0) {
      injectedHtml = injectedHtml.replace(
        '</head>',
        `${headInjections.join('\n')}\n</head>`
      );
    }

    await engine.writeComposition(injectedHtml, { duration });
    await updateProgress(videoId, 'writing_composition', '💾 Se salvează...', 33);

    // Generate TTS audio if audioPrompt provided or auto-generate
    let ttsPath = null;
    let narrationText = audioPrompt;
    if (!narrationText.trim() && options.useAudio) {
      // Auto-generate narration from video prompt
      await updateProgress(videoId, 'generating_audio', '🎵 Se creează textul audio...', 33);
      try {
        const genAI = new (await import('@google/generative-ai')).GoogleGenerativeAI(process.env.GEMINI_API_KEY);
        const model = genAI.getGenerativeModel({ model: 'gemini-3.5-flash' });
        const result = await model.generateContent([
          { text: `Generează 3-5 propoziții pentru un voiceover video profesional (în română). Textul trebuie să includă AUDIO TAGS pentru a controla expresivitatea și ritmul (tag-urile sunt în engleză, textul în română).

Tag-uri disponibile (pune-le în text acolo unde e natural):
- [neutral] — ton neutru, informativ
- [positive] — ton pozitiv, prietenos
- [enthusiasm] — entuziasm, energie
- [excitement] — încântare, ușoară senzație de „wow"
- [interest] — interes, curiozitate
- [awe] — admirație, impresionant
- [slow] — încetinește ritmul (pentru info importantă)
- [short pause] — pauză scurtă între secțiuni

Exemplu de format:
[neutral] Bun venit la LumiBot, asistentul tău virtual inteligent. [short pause] [positive] Cu LumiBot poți automatiza programările non-stop. [enthusiasm] Totul, 24/7! [short pause] [excitement] Vizitează Lumi.bot și începe acum!

Return ONLY the tagged text, no explanations. Total: 40-80 cuvinte, minim 3 propoziții.` },
          { text: `Video content: ${enrichedPrompt}` },
        ]);
        narrationText = result.response.text().trim();
        console.log('[generate] auto-narration:', narrationText.slice(0, 100));
        await updateDebug(videoId, { auto_narration: narrationText });
        // Save generated text to DB so history can restore it
        await (async () => {
          try {
            const dbN = await getDb();
            dbN.run('UPDATE videos SET tts_text = ? WHERE id = ?', [narrationText, videoId]);
            await saveAndClose(dbN);
          } catch {}
        })();
        await updateProgress(videoId, 'generating_audio', '🎵 Text audio creat', 34);
      } catch (e) {
        console.error('[generate] auto-narration error:', e.message);
      }
    }

    if (narrationText.trim()) {
      await updateProgress(videoId, 'generating_audio', '🎵 Se generează audio...', 35);
      // Save narration text to DB for history restore
      try {
        const dbN = await getDb();
        dbN.run('UPDATE videos SET tts_text = ? WHERE id = ?', [narrationText, videoId]);
        await saveAndClose(dbN);
      } catch {}
      try {
        const audioDir = path.join(workDir, 'audio');
        await fs.mkdir(audioDir, { recursive: true });
        const audioResult = await generateTTS(narrationText, options.voiceName || 'Kore');
        if (audioResult instanceof ArrayBuffer || audioResult instanceof Buffer) {
          ttsPath = path.join(audioDir, 'narration.wav');
          await fs.writeFile(ttsPath, Buffer.from(audioResult));
          // Measure actual audio duration from WAV header
          try {
            audioDuration = getWavDuration(ttsPath);
            console.log(`[generate] Audio real duration: ${audioDuration.toFixed(2)}s (video requested: ${duration}s)`);
            await updateDebug(videoId, { audio_duration: audioDuration, duration_requested: duration });
          } catch (e) {
            console.warn('[generate] Could not measure WAV duration:', e.message);
          }
          await updateProgress(videoId, 'audio_done', '🎵 Audio generat', 38);
        } else {
          await updateProgress(videoId, 'audio_skip', '⚠️ Audio text-only (fallback)', 38);
        }
      } catch (e) {
        console.error('[generate] TTS error:', e.message);
        await updateProgress(videoId, 'audio_skip', '⚠️ Audio indisponibil momentan', 38);
      }
    }

    // Inject audio into composition HTML if we have it
    if (ttsPath) {
      const compositionPath = path.join(workDir, 'index.html');
      let composition = await fs.readFile(compositionPath, 'utf-8');
      // Use relative path so Chrome headless can load the audio file
      const audioRelPath = 'audio/narration.wav';
      const audioTag = `<audio id="narration" src="${audioRelPath}" data-start="0" data-duration="${audioDuration}" data-track-index="10" data-volume="0.8"></audio>`;
      composition = composition.replace('</body>', `${audioTag}\n</body>`);
      await fs.writeFile(compositionPath, composition);
      const dbA = await getDb();
      dbA.run('UPDATE videos SET tts_path = ? WHERE id = ?', [ttsPath, videoId]);
      await saveAndClose(dbA);

      // If audio is longer than the requested video duration, extend composition to match
      if (audioDuration > duration) {
        try {
          let compHtml = await fs.readFile(compositionPath, 'utf-8');
          const newDuration = Math.ceil(audioDuration);
          // Extend the root and the final scene from its actual start time.
          const root = compHtml.match(/<div\b(?=[^>]*\bid=["']root["'])[^>]*>/i);
          if (root) compHtml = compHtml.replace(root[0], root[0].replace(/data-duration=["'][\d.]+["']/i, `data-duration="${newDuration}"`));
          const scenes = [...compHtml.matchAll(/<section\b(?=[^>]*\bclass=["'][^"']*\bclip\b)[^>]*>/gi)];
          const lastScene = scenes.at(-1);
          if (lastScene) {
            const start = lastScene[0].match(/data-start=["']([\d.]+)["']/i);
            const length = lastScene[0].match(/data-duration=["']([\d.]+)["']/i);
            if (start && length) {
              const extended = Math.max(Number(length[1]), newDuration - Number(start[1]));
              compHtml = compHtml.slice(0,lastScene.index) + lastScene[0].replace(length[0], `data-duration="${extended}"`) + compHtml.slice(lastScene.index + lastScene[0].length);
            }
          }
          await fs.writeFile(compositionPath, compHtml);
          console.log(`[generate] Extended composition duration to ${newDuration}s (audio outpaces video by ${(audioDuration - duration).toFixed(1)}s)`);
          await updateDebug(videoId, { composition_extended_to: newDuration });
        } catch (e) {
          console.warn('[generate] Could not extend composition duration:', e.message);
        }
      }
    }

    // Subtitles require alignment against the actual recording. They are created
    // in the narration editor after alignment, never estimated from text length.

    // Save composition path
    const db = await getDb();
    db.run('UPDATE videos SET composition_path = ?, logo_path = ? WHERE id = ?', [workDir, brandLogoPath, videoId]);
    await saveAndClose(db);

    await updateProgress(videoId, 'validating', '🔍 Se validează conținutul...', 40);
    const lintResult = await engine.lint();
    await updateDebug(videoId, { lint: lintResult });
    if (!lintResult.ok) {
      await updateProgress(videoId, 'lint_warning', '⚠️ Mici ajustări (se continuă oricum)', 42);
    } else {
      await updateProgress(videoId, 'validated', '✅ Conținut validat', 45);
    }

    // --- STOP HERE — composition is ready, user previews first ---
    // Composition, TTS, subtitles are all saved in workDir
    // Now set status to 'composition_ready' instead of rendering MP4 immediately

    // Save final composition metadata
    const dbReady = await getDb();

    // Save composition path, tts_path, in workDir path
    let debugMerged = {};
    try {
      const s2 = dbReady.prepare('SELECT debug_info FROM videos WHERE id = ?');
      s2.bind([videoId]);
      if (s2.step()) debugMerged = JSON.parse(s2.getAsObject().debug_info || '{}');
      s2.free();
    } catch {}
    debugMerged.composition_done = { workDir };
    debugMerged._updated = new Date().toISOString();

    const readyProgress = JSON.stringify({ step: 'composition_ready', message: '✅ Conținut gata — verifică previzualizarea', pct: 45 });
    dbReady.run(
      `UPDATE videos SET status = 'composition_ready', composition_path = ?, logo_path = ?, progress = ?, debug_info = ?, updated_at = datetime('now') WHERE id = ?`,
      [workDir, brandLogoPath, readyProgress, JSON.stringify(debugMerged), videoId]
    );
    await saveAndClose(dbReady);

    console.log(`[generate] Composition ready for ${videoId}, waiting for user to trigger render`);
  } catch (err) {
    try {
      const failProgress = JSON.stringify({ step: 'failed', message: err.message, pct: 0 });
      const db = await getDb();
      db.run(`UPDATE videos SET status = 'failed', error = ?, progress = ?, updated_at = datetime('now') WHERE id = ?`,
        [err.message, failProgress, videoId]);
      await saveAndClose(db);
    } catch {}
  }
}

// ═══════════════════════════════════════════════════════════
// Stock Video Search endpoints
// ═══════════════════════════════════════════════════════════

// GET /api/video/stock/providers — list configured providers
router.get('/stock/providers', (req, res) => {
  const providers = getEnabledProviders();
  res.json({ providers });
});

// POST /api/video/stock/search — search stock video
router.post('/stock/search', async (req, res) => {
  try {
    const { query, provider: providerId, per_page, min_duration } = req.body;
    if (!query || !query.trim()) {
      return res.status(400).json({ error: 'Query is required' });
    }

    let result;
    if (providerId && providerId !== 'all') {
      result = await searchStockVideos(providerId, query.trim(), {
        perPage: per_page,
        minDuration: min_duration,
      });
    } else {
      result = await searchAllProviders(query.trim(), {
        perPage: per_page,
        minDuration: min_duration,
      });
    }

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export { generateInBackground };
export default router;
