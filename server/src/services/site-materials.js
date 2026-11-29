/** Brand images of the website used as visual identity, saved as project materials. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { detectMedia, downloadMedia } from './media-import.js';
import { addAsset } from './project-assets.js';
import { studioRead } from './studio-store.js';

const run = promisify(execFile);
const CHROME = () => process.env.CHROME_HEADLESS_SHELL_PATH || '/usr/local/bin/chrome-headless-shell';
const MAX_IMAGES = 12, MIN_BYTES = 1500, MAX_BYTES = 10 * 1024 * 1024, MIN_SIDE = 96, SVG_SIDE = 1024;
const EXTENSIONS = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };

const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))?.slice(1).find(value => value !== undefined);
const unescape = text => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Candidate images in order of usefulness: logo, social cover, large icons, content. */
export function findSiteImages(html, pageUrl) {
  const found = [];
  const add = (rank, source, alt = '') => {
    if (!source || source.startsWith('data:')) return;
    try {
      const url = new URL(unescape(source), pageUrl);
      if (['http:', 'https:'].includes(url.protocol)) found.push({ rank, url: url.href, alt: unescape(alt).replace(/\s+/g, ' ').trim() });
    } catch {}
  };
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const source = attribute(tag, 'src') || attribute(tag, 'data-src');
    const alt = attribute(tag, 'alt') || '';
    const logo = /logo/i.test(`${source} ${alt} ${attribute(tag, 'class') || ''}`);
    const sides = ['width', 'height'].map(name => Number(attribute(tag, name))).filter(value => value > 0);
    // Flags, bullets and tracking pixels are declared small.
    if (!logo && sides.length && Math.max(...sides) < MIN_SIDE) continue;
    add(logo ? 0 : 3, source, alt);
  }
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (/^(og:image|twitter:image)$/i.test(attribute(tag, 'property') || attribute(tag, 'name') || '')) add(1, attribute(tag, 'content'), 'Imagine de prezentare');
  }
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attribute(tag, 'rel') || '').toLowerCase(), size = parseInt(attribute(tag, 'sizes'), 10) || 0;
    if (rel.startsWith('apple-touch-icon') || (rel.includes('icon') && size >= MIN_SIDE)) add(2, attribute(tag, 'href'), 'Pictograma aplicației');
  }
  const seen = new Set();
  return found.sort((a, b) => a.rank - b.rank).filter(item => !seen.has(item.url) && seen.add(item.url)).slice(0, MAX_IMAGES);
}

const isSvg = buffer => /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(buffer.subarray(0, 2000).toString('utf8'));

/** SVG is not accepted as a material; draw it to PNG. As an <img> it cannot run scripts. */
export async function rasterizeSvg(buffer) {
  const head = buffer.toString('utf8').match(/<svg\b[^>]*>/i)?.[0] || '';
  const box = attribute(head, 'viewBox')?.trim().split(/[\s,]+/).map(Number);
  const width = box?.[2] > 0 ? box[2] : parseFloat(attribute(head, 'width')) || SVG_SIDE;
  const height = box?.[3] > 0 ? box[3] : parseFloat(attribute(head, 'height')) || SVG_SIDE;
  const scale = SVG_SIDE / Math.max(width, height);
  const size = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'svg-'));
  try {
    const page = path.join(dir, 'page.html'), output = path.join(dir, 'image.png');
    await fs.writeFile(page, `<style>html,body{margin:0;background:transparent}img{display:block;width:${size[0]}px;height:${size[1]}px;object-fit:contain}</style><img src="data:image/svg+xml;base64,${buffer.toString('base64')}">`);
    await run(CHROME(), ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars', '--default-background-color=00000000', `--window-size=${size.join(',')}`, `--screenshot=${output}`, `file://${page}`], { timeout: 20000 });
    return await fs.readFile(output);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

function materialName(image, host, extension) {
  const file = decodeURIComponent(new URL(image.url).pathname.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '');
  return `${(image.alt || file || 'imagine').slice(0, 60)} - ${host}`.replace(/[[\]()\\/\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() + extension;
}

/** Save the website images once per project; returns the new and the known ones. */
export async function saveSiteMaterials(projectId, html, pageUrl) {
  const host = new URL(pageUrl).hostname;
  const saved = [];
  for (const image of findSiteImages(html, pageUrl)) {
    try {
      const known = await studioRead(data => data.assets.find(asset => asset.projectId === projectId && asset.sourceUrl === image.url));
      if (known) { saved.push(known); continue; }
      let buffer = await downloadMedia(image.url, { redirects: 3 });
      if (buffer.length > MAX_BYTES) continue;
      if (isSvg(buffer)) buffer = await rasterizeSvg(buffer);
      const media = detectMedia(buffer);
      if (media?.kind !== 'image' || buffer.length < MIN_BYTES) continue;
      saved.push(await addAsset(projectId, materialName(image, host, EXTENSIONS[media.mime] || ''), buffer, image.url, { site: { host, pageUrl } }));
    } catch (err) { console.warn(`[site] ${image.url}: ${err.message}`); }
  }
  return saved;
}
