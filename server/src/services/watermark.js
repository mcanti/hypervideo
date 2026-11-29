import fs from 'node:fs';
import { findRoot, insertIntoRoot, parseHtml } from './composition-html.js';

// Embedded as a data URI so the composition stays self-contained in headless Chrome.
let defaultLogo;
export function defaultLogoDataUri() {
  if (defaultLogo === undefined) {
    try { defaultLogo = `data:image/png;base64,${fs.readFileSync(new URL('../assets/logo-inv.png', import.meta.url)).toString('base64')}`; }
    catch { defaultLogo = null; }
  }
  return defaultLogo;
}

const BLOCK = /<!-- www2video-watermark:start -->[\s\S]*?<!-- www2video-watermark:end -->\n?/g;
// Compositions generated before the watermark became configurable.
const LEGACY = /[ \t]*<img\b[^>]*\balt="watermark"[^>]*>\n?/gi;
const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const stripWatermark = html => html.replace(BLOCK, '').replace(LEGACY, '');

export function applyWatermark(input, mark) {
  const html = stripWatermark(input);
  if (!mark?.enabled) return html;
  const image = mark.type === 'image' ? mark.image || defaultLogoDataUri() : null;
  if (mark.type === 'image' ? !image : !mark.text.trim()) return html;
  const root = findRoot(parseHtml(html).elements);
  if (!root) return html;
  const width = Number(root.attrs['data-width']) || 1280;
  const margin = Math.round(width * mark.margin / 100);
  const [vertical, horizontal] = mark.position.split('-');
  const css = ['position:absolute', 'z-index:2147483000', 'pointer-events:none', `opacity:${mark.opacity}`, 'line-height:1.2'];
  const shift = [horizontal === 'center' ? '-50%' : '0', vertical === 'middle' ? '-50%' : '0'];
  css.push(horizontal === 'center' ? 'left:50%' : `${horizontal}:${margin}px`);
  css.push(vertical === 'middle' ? 'top:50%' : `${vertical}:${margin}px`);
  if (shift.some(value => value !== '0')) css.push(`transform:translate(${shift.join(',')})`);
  const content = mark.type === 'image'
    ? `<img src="${image}" alt="" style="display:block;width:${Math.round(width * mark.imageWidth / 100)}px;height:auto">`
    : `<span style="display:block;white-space:nowrap;font-family:'${mark.fontFamily}',sans-serif;font-weight:700;font-size:${Math.round(width * mark.textSize / 100)}px;color:${mark.textColor};text-shadow:0 1px 4px rgba(0,0,0,.6)">${escapeHtml(mark.text.trim())}</span>`;
  return insertIntoRoot(html, `<!-- www2video-watermark:start -->\n<div id="www2video-watermark" style="${css.join(';')}">${content}</div>\n<!-- www2video-watermark:end -->`);
}
