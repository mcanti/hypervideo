/**
 * Speech to text on our own machine: the sound goes to the private WhisperX
 * worker (the `alignment` service), never to an outside service.
 */
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';

const MAX_AUDIO = 100 * 1024 * 1024;
const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });

// Not `fetch`: it gives up after five minutes without an answer, and long audio takes longer.
const post = (url, body, timeoutMs) => new Promise((resolve, reject) => {
  const request = (url.protocol === 'https:' ? https : http).request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, response => {
    const chunks = [];
    response.on('data', chunk => chunks.push(chunk));
    response.on('end', () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    response.on('error', reject);
  });
  const timer = setTimeout(() => request.destroy(new Error('timeout')), timeoutMs);
  request.on('error', reject);
  request.on('close', () => clearTimeout(timer));
  request.end(body);
});

export async function transcribe(audioFile, { timeoutMs = 45 * 60_000 } = {}) {
  if (!process.env.WHISPERX_URL) throw problem(503, 'Transcrierea locală nu este configurată (serviciul „alignment”, WHISPERX_URL).');
  const audio = await fs.readFile(audioFile);
  if (audio.length > MAX_AUDIO) throw problem(400, 'Sunetul este prea lung pentru transcriere. Alege un interval mai scurt.');
  let response;
  try { response = await post(new URL('/transcribe', process.env.WHISPERX_URL), JSON.stringify({ audio: audio.toString('base64') }), timeoutMs); }
  catch (err) { throw problem(502, `Serviciul de transcriere nu răspunde (${err.message}). Verifică containerul „alignment”.`); }
  if (response.status === 404) throw problem(502, 'Serviciul de transcriere este o versiune veche: reconstruiește imaginea „alignment”.');
  let result;
  try { result = JSON.parse(response.text); } catch { throw problem(502, 'Răspuns invalid de la serviciul de transcriere.'); }
  if (response.status !== 200 || !Array.isArray(result.segments)) throw problem(502, `Transcrierea a eșuat: ${result.error || response.status}`);
  return {
    language: String(result.language || ''),
    device: String(result.device || ''),
    segments: result.segments.filter(item => Number.isFinite(item?.start) && typeof item.text === 'string' && item.text.trim()).map(item => ({ start: item.start, end: item.end, text: item.text.trim() })),
  };
}
