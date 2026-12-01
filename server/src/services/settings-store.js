import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { studioRoot } from './studio-store.js';

export const POSITIONS = ['top-left','top-center','top-right','middle-left','middle-center','middle-right','bottom-left','bottom-center','bottom-right'];
export const FONTS = ['Arial','Georgia','Verdana','Tahoma','Trebuchet MS','Impact','Courier New'];
const MAX_IMAGE_CHARS = 1.5 * 1024 * 1024; // about 1.1 MB of image data

export const defaultSettings = () => ({
  watermark: { enabled: true, type: 'image', image: null, text: 'Cognitum', textColor: '#ffffff', fontFamily: 'Arial', position: 'bottom-right', imageWidth: 14, textSize: 3, opacity: 0.5, margin: 3 },
  defaults: { duration: 10, width: 1280, height: 720, voiceName: 'Kore' },
  ai: { visualCheck: false },
});

const fail = message => Object.assign(new Error(message), { status: 400 });
const number = (value, min, max, name) => {
  const result = Number(value);
  if (value === '' || value === null || !Number.isFinite(result) || result < min || result > max) throw fail(`${name} must be between ${min} and ${max}.`);
  return result;
};

/** Validate a full or partial settings object on top of a base. */
export function normalizeSettings(input = {}, base = defaultSettings()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Invalid settings.');
  const mark = { ...base.watermark, ...input.watermark }, defaults = { ...base.defaults, ...input.defaults }, ai = { ...base.ai, ...input.ai };
  if (typeof mark.enabled !== 'boolean') throw fail('Watermark enabled must be true or false.');
  if (!['image','text'].includes(mark.type)) throw fail('Watermark type must be image or text.');
  if (mark.image !== null && (typeof mark.image !== 'string' || mark.image.length > MAX_IMAGE_CHARS || !/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/.test(mark.image))) throw fail('Watermark image must be a PNG, JPEG, WebP or SVG file of at most 1 MB.');
  if (typeof mark.text !== 'string' || mark.text.length > 120) throw fail('Watermark text must have at most 120 characters.');
  if (!/^#[0-9a-f]{6}$/i.test(mark.textColor)) throw fail('Invalid watermark color.');
  if (!FONTS.includes(mark.fontFamily)) throw fail('Unsupported watermark font.');
  if (!POSITIONS.includes(mark.position)) throw fail('Unsupported watermark position.');
  if (typeof defaults.voiceName !== 'string' || !/^[A-Za-z]{2,40}$/.test(defaults.voiceName)) throw fail('Invalid default voice.');
  if (typeof ai.visualCheck !== 'boolean') throw fail('Visual check must be true or false.');
  return {
    ai: { visualCheck: ai.visualCheck },
    watermark: { enabled: mark.enabled, type: mark.type, image: mark.image, text: mark.text, textColor: mark.textColor, fontFamily: mark.fontFamily, position: mark.position,
      imageWidth: number(mark.imageWidth, 2, 60, 'Image width'), textSize: number(mark.textSize, 1, 12, 'Text size'), opacity: number(mark.opacity, 0.05, 1, 'Opacity'), margin: number(mark.margin, 0, 15, 'Margin') },
    defaults: { duration: Math.round(number(defaults.duration, 1, 120, 'Duration')), width: Math.round(number(defaults.width, 240, 3840, 'Width')), height: Math.round(number(defaults.height, 240, 3840, 'Height')), voiceName: defaults.voiceName },
  };
}

const file = () => path.join(studioRoot(), 'settings.json');

export async function readSettings() {
  try { return normalizeSettings(JSON.parse(await fs.readFile(file(), 'utf8'))); }
  catch (err) {
    if (err.code === 'ENOENT') return defaultSettings();
    throw err;
  }
}

export async function writeSettings(input) {
  const settings = normalizeSettings(input, await readSettings());
  await fs.mkdir(studioRoot(), { recursive: true });
  const temp = `${file()}.${randomUUID()}.tmp`;
  try { await fs.writeFile(temp, JSON.stringify(settings), { flag: 'wx' }); await fs.rename(temp, file()); }
  finally { await fs.rm(temp, { force: true }); }
  return settings;
}
