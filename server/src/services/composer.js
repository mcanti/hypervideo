import { GoogleGenerativeAI } from '@google/generative-ai';
import { repairComposition } from './composition-repair.js';
import { selectThreeSkills, threeGuide } from './three-skills.js';
import { findDirection } from './art-direction.js';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

/**
 * Generate a HyperFrames composition HTML from a natural language prompt
 * Retries on transient failures (503, 429)
 */
export async function composeFromPrompt(prompt, options = {}) {
  const model = genAI.getGenerativeModel({ model: 'gemini-3.5-flash' });

  let duration = parseInt(options.duration) || 10;
  duration = Math.min(Math.max(duration, 1), 120);
  const width = options.width || 1280;
  const height = options.height || 720;

  // Brand logo relative path (within workDir, e.g. 'assets/logo-site.png')
  let BRAND_LOGO_REL_PATH = null;
  if (options.brandLogoRelPath) {
    BRAND_LOGO_REL_PATH = options.brandLogoRelPath;
  }

  // Stock video URLs (remote or local relative paths)
  const stockVideos = options.stockVideos || [];

  // Build video-specific instructions
  const videoInstructions = stockVideos.length > 0
    ? `\n## Stock Video Footage — you MUST use the provided video clips as background footage
- ${stockVideos.length > 1 ? 'Use each video as the background of a different scene' : 'Use the video as the background of one or more scenes'}
- Available stock videos:
${stockVideos.map((v, i) => `  ${i + 1}. src="${v.compositionUrl || v.url}" — ${v.description}`).join('\n')}
- Keep the footage clearly visible: darken only behind text`
    : ((options.mediaUrls?.length || options.projectAssets?.some(asset => asset.kind === 'video')) ? '\n- User-provided media may be used as image or video elements where appropriate.' : '\n- NO video elements in the HTML (we add them separately)');

  const systemPrompt = `You are a HyperFrames composition expert. Generate ONLY the HTML content for a video composition.

IMPORTANT — You MUST follow the HyperFrames pattern EXACTLY:

## Structure
- Root: <div id="root" data-composition-id="main" data-start="0" data-width="${width}" data-height="${height}" data-duration="N" style="position:relative; width:${width}px; height:${height}px; overflow:hidden; background:#...;">
- Every SCENE is a DIRECT child of #root
\- Each scene is a <section id="scene-0" class="clip" data-start="0" data-duration="M" data-track-index="1" style="position:absolute; inset:0; ...">
- Nested inside this section goes the scene's content using whatever layout makes sense (flexbox, grid, text, images, etc.)
- Sequential scenes: scene-0 starts at 0, scene-1 starts at previous scene's data-duration, etc.
- Include <script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script> in <head>
- GSAP timeline: const tl = gsap.timeline({ paused: true }); window.__timelines["main"] = tl;
- GSAP targets use CSS selectors like tl.from("#scene-0 h1", { ... })
- NO exit animations — the clip lifecycle handles hiding scenes
- Animate with tl.from or tl.fromTo: transforms, opacity, clip-path, SVG stroke drawing, staggers. Elements may keep moving slowly while their scene lasts (a push-in, a drift) as a finite tween on the timeline
- Give the motion a character of its own: vary durations and eases (power, expo, back, elastic, sine, steps) instead of the same fade-up everywhere
- First animation offset by 0.1-0.3s
- Deterministic: no Math.random(), no Date.now(), never repeat: -1

## Visual design — be bold and specific
You are also the art director. The video must look designed for its subject, not filled into a template.
- Choose background, palette, typography, layout and motion to fit the subject and any art direction given. Light, dark and saturated looks are all valid.
- Do not fall back on the generic look: a near-black background, centred stacked text, translucent rounded cards, purple accents or Arial. Use one of these only if the brief or the direction asks for it.
- Compose every scene differently: for example full-bleed type, a split screen, an asymmetric grid, an oversized number, a diagram or illustration drawn with inline SVG or CSS shapes. Keep one visual thread across the scenes.
- Fonts: any Google Fonts family, loaded in <head> with <link href="https://fonts.googleapis.com/css2?family=...&display=swap" rel="stylesheet">. Pick families that support the language of the text (Romanian needs ă â î ș ț). End every font-family with a generic fallback.
- NEVER use CSS variables like var(--font-body) or var(--primary-font) in font-family
- Readability comes first: strong contrast; font sizes headlines 42px+, body 18px+, labels 14px+; text stays at least 6% of the width away from the edges and never overlaps other text. Decorative shapes may bleed off the frame.
- Capitals carry accents above them (Î, Â, Ă): give headlines a line-height of at least 1.2, and leave that room inside any overflow:hidden or clip-path reveal, so no accent is cut or touches the line above
- If you use Unicode symbols / emojis, use ONLY common standard ones (👉 ⭐ ✅ ❌ 🚀 👨‍💻 etc.) — avoid obscure emoji that may show as missing glyphs

## Facts
- Be inventive with the design, never with the facts. Say only what the brief and the materials say: do not invent offers, prices, anything "free", durations, deadlines, guarantees, results, figures, testimonials or features
- Decorative labels follow the same rule. All on-screen text is in the language the brief asks for; if it asks for none, in the language it is written in

## CRITICAL Rules
- class="clip" goes ONLY on direct children of #root (scene sections)
- Elements INSIDE a scene section do NOT have class="clip"
- Every clip has: id, class="clip", data-start, data-duration, data-track-index
- Root has: id="root", data-composition-id="main", data-width="${width}", data-height="${height}", data-duration
- position: absolute; inset: 0 on every scene clip section
|- Output ONLY the complete HTML starting with <!DOCTYPE html>, ending with </html>
|- NO markdown fences, NO backticks, NO explanations, NO code blocks
${videoInstructions}

## Video elements (only when videos are provided)
- A <video> is NEVER nested inside a scene section. It is a direct child of #root, placed immediately BEFORE the section it belongs to
- Format: <video id="video-0" data-scene="scene-0" src="..." muted playsinline loop data-start="0" data-duration="M" data-track-index="0" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0;"></video>
- data-start and data-duration equal those of its scene
- A section above a video has a transparent background
- Footage and photos must be clearly visible: place a gradient only behind text, with at most 0.55 opacity elsewhere; never cover a whole video with a dark layer

|- NOTĂ: Watermark-ul logo al aplicației e adăugat automat de sistem — NU include watermark-ul aplicației în HTML
|- Dacă primești un logo al site-ului/clientului (brand logo), îl poți include ca element vizual în compoziție (ex: în colț, în ultima scenă, ca element decorativ)
`;

  const userPrompt = `Create a ${duration}-second video composition for: ${prompt}

The total duration is EXACTLY ${duration} seconds. If there are multiple scenes, their durations must add up to ${duration}.`;

  const brandSection = [];
  if (options.projectAssets?.length) {
    brandSection.push(`Project assets are copied alongside the composition. Use the exact relative paths below, not external URLs. Use assets where requested in the brief. For video and audio use HyperFrames media timing attributes; do not invent files:\n${options.projectAssets.map(a => `- ${a.name} (${a.kind}): ${a.path}`).join('\n')}`);
  }
  const siteMaterials = options.projectAssets?.filter(a => options.siteAssetIds?.includes(a.id)) || [];
  if (siteMaterials.length) {
    brandSection.push(`These materials are real images from the brand's website (logo, screenshots, photos). Prefer them over invented mockups wherever they illustrate a scene; skip the ones that do not fit:\n${siteMaterials.map(a => `- ${a.name}: ${a.path}`).join('\n')}`);
  }
  for (const [label, value] of [['Target audience', options.audience], ['Visual style', options.creativeStyle], ['Goal and key message', options.creativeGoal]]) {
    if (typeof value === 'string' && value.trim()) brandSection.push(`${label}: ${value.trim().slice(0, 500)}`);
  }
  if (options.projectAssets?.some(a => a.kind === 'audio')) {
    brandSection.push(`When the brief uses an audio asset (music or sound effect), add it as a direct child of #root with a unique id: <audio id="audio-1" src="media/..." data-start="0" data-duration="${duration}" data-track-index="11" data-volume="0.25"></audio>. Each further audio element uses the next track index. Set data-start and data-duration to the moment it should be heard; keep background music at data-volume 0.25 so a voiceover stays clear.`);
  }
  if (options.mediaUrls?.length) {
    brandSection.push(`The user supplied these direct media URLs. Use them as image or video elements as appropriate to the user's brief. Preserve each URL exactly and do not invent additional assets:\n${options.mediaUrls.map((url, i) => `${i + 1}. ${url}`).join('\n')}`);
  }
  const direction = findDirection(options.artDirection);
  if (direction) brandSection.push(`Art direction for this video. Follow its palette, typography, composition and motion; where the brief asks for something else, the brief wins:\n${direction.brief}`);
  // Only colours and fonts somebody chose: they take precedence over the direction's.
  const colors = (options.brandColors || []).filter(Boolean), fonts = (options.brandFonts || []).filter(Boolean);
  if (colors.length) {
    brandSection.push(`Brand color palette: ${JSON.stringify(colors)}. Use these as accent colors.`);
  }
  if (fonts.length) {
    brandSection.push(`Use these fonts if available: ${JSON.stringify(fonts)}. Fall back to real font names if not.`);
  }
  if (options.websiteName) {
    brandSection.push(`Website/brand name: ${options.websiteName}. Include it in the content.`);
  }
  if (options.themeColor) {
    brandSection.push(`Primary brand color: ${options.themeColor}. Use this as the main accent color in the video.`);
  }
  if (options.narrationText) {
    brandSection.push(`Text content to include: ${options.narrationText}`);
  }
  if (BRAND_LOGO_REL_PATH) {
    brandSection.push(`A brand logo image is available at "${BRAND_LOGO_REL_PATH}" (relative to this file). Include it as a visual element in the composition — typically in the corner of the last scene, a brand reveal scene, or as a subtle brand element throughout. Use: <img src="__BRAND_LOGO__" style="..." />`);
  }

  // 3D only when the request needs it: the rules and reference notes are long.
  const three = await selectThreeSkills({ brief: [prompt, options.creativeStyle].filter(Boolean).join('\n'), mode: options.threeD });
  await options.onThree?.(three);
  const threeRules = three.use3d ? await threeGuide(three.skills, { width, height }) : '';
  if (three.use3d) brandSection.push('Build the 3D parts of this video with Three.js, following the 3D rules exactly.');

  // Said last, because a rich look tempts the model to fill it with made-up words.
  brandSection.push('Before answering, check every visible word, including small labels and ornaments: it is in the language the brief asks for (or else is written in) and the brief or the materials support it. No filler labels in another language, and no invented numbers, times, dates, codes, coordinates, app names or claims. Where a design has room for a label and there is nothing true to put in it, leave a shape instead.');

  const fullPrompt = brandSection.length > 0
    ? `${userPrompt}\n\n${brandSection.join('\n')}`
    : userPrompt;

  // Retry up to 3 times with backoff on 503/429
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await model.generateContent([
        { text: systemPrompt },
        ...(threeRules ? [{ text: threeRules }] : []),
        { text: fullPrompt },
      ]);
      let html = result.response.text();

      // Clean stubborn markdown fences
      html = html.replace(/^```html?\s*/gm, '');
      html = html.replace(/^```\s*$/gm, '');
      html = html.replace(/```/g, '');
      html = html.trim();

      // Replace brand logo placeholder with relative path (resolvable from workDir)
      if (BRAND_LOGO_REL_PATH) {
        html = html.replace(/__BRAND_LOGO__/g, BRAND_LOGO_REL_PATH);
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
    } catch (err) {
      lastError = err;
      const isRetryable = err.message?.includes('503') || err.message?.includes('429') || err.message?.includes('500');
      if (isRetryable && attempt < 2) {
        const delay = (attempt + 1) * 5000;
        console.log(`[composer] Gemini ${err.message?.slice(0, 50)}... retry ${attempt + 1}/3 in ${delay}ms`);
        await new Promise(r => setTimeout(r, delay));
      } else {
        throw err;
      }
    }
  }
  throw lastError;
}

/**
 * Extract visual identity from CSS/HTML content
 * Returns design tokens
 */
export function extractDesignTokens(html, cssContent) {
  const colors = new Set();
  const fonts = new Set();

  // Extract hex colors
  const hexRegex = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g;
  let match;
  while ((match = hexRegex.exec(html || '')) !== null) {
    const color = match[0].toLowerCase();
    // Skip common neutral colors
    if (!['#000', '#000000', '#fff', '#ffffff', '#333', '#666', '#999', '#ccc'].includes(color)) {
      colors.add(color);
    }
  }
  while ((match = hexRegex.exec(cssContent || '')) !== null) {
    const color = match[0].toLowerCase();
    if (!['#000', '#000000', '#fff', '#ffffff', '#333', '#666', '#999', '#ccc'].includes(color)) {
      colors.add(color);
    }
  }

  // Extract Google Fonts
  const gfRegex = /fonts\.googleapis\.com\/css2\?family=([^&\"]+)/g;
  while ((match = gfRegex.exec(html || '')) !== null) {
    const families = match[1].split('&family=');
    families.forEach(f => {
      fonts.add(decodeURIComponent(f).split(':')[0].replace(/\+/g, ' '));
    });
  }

  return {
    colors: Array.from(colors).slice(0, 6),
    fonts: Array.from(fonts).slice(0, 3),
  };
}

/**
 * Generate TTS audio narration using Gemini
 * Returns base64-encoded audio content
 */
export async function generateTTS(text, voice = 'Kore') {
  // Use Google Cloud Text-to-Speech via dedicated service
  try {
    const { generateTTS: gcloudTTS } = await import('../services/tts.js');
    return await gcloudTTS(text, voice);
  } catch (err) {
    console.error('[composer] TTS error:', err.message);
    return { text: err.message };
  }
}

/**
 * Generate subtitles in WebVTT format
 * @param {string} text - Narration text to split into subtitle cues
 * @param {number} totalDuration - Total video duration in seconds
 * @returns {string} WebVTT content
 */
export function generateSubtitles(text, totalDuration = 10) {
  // Split text into sentences
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(s => s.length > 0);

  if (sentences.length === 0) {
    return 'WEBVTT\n\n';
  }

  const durationPerSentence = totalDuration / sentences.length;
  const lines = ['WEBVTT', ''];

  sentences.forEach((sentence, i) => {
    const start = i * durationPerSentence;
    const end = Math.min((i + 1) * durationPerSentence, totalDuration);

    const fmt = (secs) => {
      const totalMs = Math.round(secs * 1000);
      const h = Math.floor(totalMs / 3600000);
      const m = Math.floor((totalMs % 3600000) / 60000);
      const s = Math.floor((totalMs % 60000) / 1000);
      const ms = totalMs % 1000;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
    };

    lines.push(`${i + 1}`);
    lines.push(`${fmt(start)} --> ${fmt(end)}`);
    lines.push(sentence);
    lines.push('');
  });

  return lines.join('\n');
}
