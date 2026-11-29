import { normalizeCompositionDuration } from './composition-duration.js';
import { repairComposition } from './composition-repair.js';
import { applyWatermark } from './watermark.js';
import { readSettings } from './settings-store.js';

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
