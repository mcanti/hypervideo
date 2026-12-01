import { normalizeCompositionDuration } from './composition-duration.js';
import { repairComposition } from './composition-repair.js';
import { applyWatermark } from './watermark.js';
import { readSettings } from './settings-store.js';

// A composition is written by a model from untrusted text: its scripts may load
// libraries, but may not send anything to other servers. The preview runtime reads
// the composition's own files, and the editor needs the same origin, so this is
// only one layer next to the checks on the generated code.
export const COMPOSITION_POLICY = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net",
  "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
  "img-src 'self' data: blob: https:", "media-src 'self' data: blob: https:",
  "connect-src 'self' data: blob: https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com https://fonts.gstatic.com", "frame-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'self'",
].join('; ');

/** The HTML that is previewed and rendered: repaired, timed and watermarked. */
export async function prepareComposition(html) {
  const { watermark } = await readSettings();
  return applyWatermark(repairComposition(normalizeCompositionDuration(html)), watermark);
}

// Without the runtime the browser player only drives GSAP: inactive scenes stay
// visible and media does not follow the timeline. The renderer brings its own.
// Keep the version equal to the player pinned in client/index.html.
const PREVIEW_RUNTIME = '<script src="https://cdn.jsdelivr.net/npm/@hyperframes/core@0.9.106/dist/hyperframe.runtime.iife.js"></script>';
const PLAYER = 'https://cdn.jsdelivr.net/npm/@hyperframes/player@0.9.106/dist/hyperframes-player.global.js';

/** A standalone page that plays a composition with play, seek and sound controls. */
export const previewPage = ({ source, width, height }) => `<!DOCTYPE html>
<html lang="ro"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Previzualizare video</title><link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>html,body{margin:0;height:100%;background:#14151f}body{display:flex;align-items:center;justify-content:center}.frame{width:min(100vw,calc(100vh * ${width / height}));aspect-ratio:${width} / ${height}}hyperframes-player{display:block;width:100%;height:100%}</style>
<script src="${PLAYER}"></script></head>
<body><div class="frame"><hyperframes-player src="${source}" controls></hyperframes-player></div></body></html>`;
export const withPreviewRuntime = html => html.includes('hyperframe.runtime.iife.js') ? html : html.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `${PREVIEW_RUNTIME}\n</body>`);
