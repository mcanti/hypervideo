import { Router } from 'express';
import { speak, speechFile, SPEECH_KEY } from '../services/speech.js';
import { normalizeScript, lineInput } from '../services/narration-script.js';

const router = Router();

// Generate (or reuse) the audio of one line so it can be heard before saving.
router.post('/', (req, res, next) => {
  const { voice, style, direction, text, take } = req.body || {};
  Promise.resolve().then(async () => {
    const script = normalizeScript({ voice, style, segments: [{ text, direction, take }] });
    const { key, duration } = await speak(lineInput(script, script.segments[0]));
    res.json({ key, duration: Math.round(duration * 1000) / 1000, url: `/api/speech/${key}.wav` });
  }).catch(err => err.expose ? res.status(err.status).json({ error: err.message }) : next(err));
});

router.get('/:file', (req, res) => {
  const key = req.params.file.replace(/\.wav$/, '');
  if (!SPEECH_KEY.test(key)) return res.status(404).json({ error: 'Not found' });
  res.type('audio/wav').sendFile(speechFile(key), error => { if (error && !res.headersSent) res.status(404).json({ error: 'Not found' }); });
});

export default router;
