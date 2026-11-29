import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { logger } from './services/logger.js';
import { recoverInterruptedJobs } from './services/recover-jobs.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3017;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Health check
app.get('/health', (req, res) => res.json({ ok: true, service: 'www2video' }));

// Serve local assets (logo, etc.)
const assetsDir = path.resolve(__dirname, 'assets');
app.use('/assets', express.static(assetsDir));

// API routes
import narrationRoutes from './routes/narration.js';
app.use('/api/narration', narrationRoutes);
import projectRoutes from './routes/projects.js';
app.use('/api/projects', projectRoutes);
import speechRoutes from './routes/speech.js';
app.use('/api/speech', speechRoutes);
import stockRoutes from './routes/stock.js';
app.use('/api/stock', stockRoutes);
import settingsRoutes from './routes/settings.js';
app.use('/api/settings', settingsRoutes);
import sceneRoutes from './routes/scenes.js';
app.use('/api/scenes', sceneRoutes);
import videoRoutes from './routes/video.js';
app.use('/api/video', videoRoutes);
import historyRoutes from './routes/history.js';
app.use('/api', historyRoutes);

// Pre-warm sql.js WASM on startup
let sqlJsWarmed = false;
async function warmSqlJs() {
  try {
    const initSqlJs = (await import('sql.js')).default;
    await initSqlJs();
    sqlJsWarmed = true;
    logger.info('sql.js warmed up');
  } catch (e) {
    logger.warn({ err: e }, 'sql.js warmup failed');
  }
}
warmSqlJs();

// Serve built frontend in production
const clientDist = path.resolve(__dirname, '../../client/dist');
app.use(express.static(clientDist));

// 404 for unknown API routes
app.use('/api', notFoundHandler);

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(clientDist, 'index.html'), err => {
    if (err && !res.headersSent) res.status(404).json({ error: 'not found' });
  });
});

// Global error handler (must be last)
app.use(errorHandler);

recoverInterruptedJobs().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    logger.info({ port: PORT }, 'www2video server started');
  });
}).catch(err => { logger.fatal({ err }, 'Could not recover interrupted jobs'); process.exitCode = 1; });
