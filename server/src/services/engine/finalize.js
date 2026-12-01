/**
 * The fixes every generated composition gets, whichever engine wrote it: fences,
 * the root's attributes, GSAP and the timeline, scene positioning and media the
 * renderer can play.
 */
import { repairComposition } from '../composition-repair.js';

export function finalizeComposition(text, { width, height, duration, brandLogoRelPath = null }) {
  let html = String(text);

  // Clean stubborn markdown fences
  html = html.replace(/^```html?\s*/gm, '');
  html = html.replace(/^```\s*$/gm, '');
  html = html.replace(/```/g, '');
  html = html.trim();

  // Replace brand logo placeholder with relative path (resolvable from workDir)
  if (brandLogoRelPath) {
    html = html.replace(/__BRAND_LOGO__/g, brandLogoRelPath);
  }

  // Extract actual HTML if wrapped oddly
  if (!html.startsWith('<!DOCTYPE html') && !html.startsWith('<html')) {
    const match = html.match(/<!DOCTYPE html[\s\S]*?<\/html>/i);
    if (match) html = match[0];
  }

  // Fix 1: Ensure root div has data-width/data-height/data-duration/data-composition-id
  if (!html.includes('data-width=')) {
    html = html.replace(
      /<div[^>]*id="root"[^>]*>/i,
      (match) => {
        let fixed = match;
        if (!fixed.includes('data-width=')) fixed = fixed.replace('id="root"', `id="root" data-width="${width}" data-height="${height}"`);
        if (!fixed.includes('data-composition-id=')) fixed = fixed.replace('data-width=', 'data-composition-id="main" data-width=');
        if (!fixed.includes('data-duration=')) fixed = fixed.replace(`data-height="${height}"`, `data-height="${height}" data-duration="${duration}"`);
        return fixed;
      }
    );
  }

  // Fix 2: Ensure <head> has GSAP script
  if (!html.includes('gsap.min.js') && !html.includes('gsap@')) {
    html = html.replace(
      '</head>',
      `  <script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>\n</head>`
    );
  }

  // Fix 3: Ensure GSAP timeline with window.__timelines["main"] exists
  if (!html.includes('window.__timelines')) {
    // Find the last </script> before </body> and inject timeline
    html = html.replace(
      /(<\/script>)\s*<\/body>/i,
      `$1
<script>
  window.__timelines = window.__timelines || {};
  const mainTl = gsap.timeline({ paused: true });
  window.__timelines["main"] = mainTl;
</script>
  </body>`
    );
  }

  // Fix 4: Ensure clip sections have correct class and positioning
  // Gemini might use display:flex on the scene instead of position:absolute
  html = html.replace(
    /<(section|div)([^>]*class="clip[^"]*"[^>]*?)style="([^"]*)"/g,
    (match, tag, before, style) => {
      if (style.includes('position:absolute') || style.includes('position: absolute')) return match;
      return `<${tag}${before}style="position:absolute; inset:0; ${style}"`;
    }
  );

  // Fix 5: Add position:absolute to root style if missing
  html = html.replace(
    /<div([^>]*id="root"[^>]*?)style="([^"]*)"/,
    (match, before, style) => {
      if (style.includes('position:relative') || style.includes('position: relative')) return match;
      return `<div${before}style="position:relative; ${style}"`;
    }
  );

  // Fix 6: Ensure data-duration on root matches requested duration
  html = html.replace(
    /(data-duration=)"(\d+)"/,
    (match, attr, val) => {
      return `${attr}"${duration}"`;
    }
  );

  // Fix 6b: Ensure data-width and data-height on root match requested dimensions
  html = html.replace(
    /(<div[^>]*id="root"[^>]*?)data-width="(\d+)"/,
    (match, before, val) => `${before}data-width="${width}"`
  );
  html = html.replace(
    /(<div[^>]*id="root"[^>]*?)data-height="(\d+)"/,
    (match, before, val) => `${before}data-height="${height}"`
  );

  // Fix 7: Strip .clip opacity:0 — NOT a HyperFrames convention, breaks GSAP from()
  html = html.replace(/\.clip\s*\{\s*opacity\s*:\s*0\s*;?\s*\}\s*\/\*?\s*HyperFrames will manage visibility\s*\*?\//gi, '');
  html = html.replace(/\.clip\s*\{\s*opacity\s*:\s*0\s*;?\s*\}/gi, '');

  // Fix 8: Ensure root has data-start="0" (HyperFrames expects it)
  if (!html.match(/<div[^>]*id="root"[^>]*data-start=/i)) {
    html = html.replace(
      /(<div[^>]*id="root"[^>]*?)>/i,
      (match, before) => `${before} data-start="0">`
    );
  }

  // Fix 9: page background fallback for clip edges. It must be CSS: an extra
  // element before #root is treated by HyperFrames as the composition root.
  const rootBgMatch = html.match(/background:\s*(#[a-fA-F0-9]{3,6})/);
  if (rootBgMatch) {
    html = html.replace('</head>', `  <style id="www2video-page-background">html,body{margin:0;background:${rootBgMatch[1]};}</style>\n</head>`);
  }

  // Fix 10: media structure the renderer can play (watermark is added at preview/render)
  html = repairComposition(html);

  return html;
}

/** A whole document with a composition root and its timeline, not a cut-off answer. */
export const isCompleteComposition = html => /<!doctype html|<html\b/i.test(html) && /<\/html\s*>/i.test(html) && /data-composition-id|id=["']root["']/.test(html);
