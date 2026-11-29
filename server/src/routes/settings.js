import { Router } from 'express';
import { readSettings, writeSettings, POSITIONS, FONTS } from '../services/settings-store.js';
import { defaultLogoDataUri } from '../services/watermark.js';

const router = Router();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const view = settings => ({ settings, positions: POSITIONS, fonts: FONTS, defaultLogo: defaultLogoDataUri() });

router.get('/', wrap(async (_req, res) => res.json(view(await readSettings()))));
router.put('/', wrap(async (req, res) => res.json(view(await writeSettings(req.body)))));
router.use((err, _req, res, next) => { if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message }); next(err); });
export default router;
