/**
 * Three.js support: which compositions use it, which reference notes the model
 * needs, and the rules that keep WebGL correct when frames are rendered by
 * seeking. The notes in ../skills/threejs come from cloudai-x/threejs-skills.
 */
import fs from 'node:fs/promises';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { findRoot, parseHtml } from './composition-html.js';

export const THREE_VERSION = '0.186.0';
const CDN = `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}`;
export const THREE_MODULE = `${CDN}/build/three.module.js`;
const IMPORT_MAP = `<script type="importmap">{"imports":{"three":"${THREE_MODULE}","three/addons/":"${CDN}/examples/jsm/"}}</script>`;
const SKILL_DIR = new URL('../skills/threejs/', import.meta.url);
const MAX_SKILLS = 3;

/** The topics the model may ask for; `fundamentals` always comes along. */
export const SKILLS = {
  fundamentals: 'scene, cameras, renderer, fog, object hierarchy, transforms',
  geometry: 'shapes, custom and instanced geometry, point clouds, lines, particles',
  materials: 'surfaces such as metal, glass, plastic or wireframe',
  lighting: 'lights, shadows, reflections, studio look',
  animation: 'keyframes, camera moves, morphing, motion over time',
  shaders: 'custom GLSL effects: waves, gradients, distortion, noise',
  postprocessing: 'glow and bloom, depth of field, color grading',
  textures: 'images used on 3D surfaces',
};

export const scriptsOf = html => [...String(html).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  .map(match => ({ attrs: match[1], code: match[2] }));

export const usesThree = html => /<script\b[^>]*\bsrc=["'][^"']*\/three(?:@|\.|\/)/i.test(html)
  || scriptsOf(html).some(({ code }) => /\bfrom\s*['"]three(?:\/[^'"]*)?['"]|\bTHREE\.|["']three["']\s*:|three(?:\.module)?(?:\.min)?\.js|three@\d/.test(code));

export const threeMode = value => value === 'on' || value === 'off' ? value : 'auto';

const SELECT_PROMPT = `You decide whether a short video needs real 3D graphics (Three.js / WebGL). The request can be in any language.
use3d is true only when it asks for 3D objects, scenes or structures, a camera moving through space, particle systems, or shader/WebGL effects. Ordinary motion graphics (animated text, slides, cards, transitions, flat charts, photos or footage) are false.
Also choose at most ${MAX_SKILLS - 1} reference topics that help most:
${Object.entries(SKILLS).filter(([name]) => name !== 'fundamentals').map(([name, description]) => `- ${name}: ${description}`).join('\n')}
Answer with JSON only: {"use3d": boolean, "skills": ["topic"]}`;

/** Ask whether the request needs 3D, and which notes help write it. */
export async function selectThreeSkills({ brief, mode = 'auto' }) {
  const chosenMode = threeMode(mode);
  if (chosenMode === 'off') return { use3d: false, skills: [] };
  let answer = {};
  try {
    const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY)
      .getGenerativeModel({ model: 'gemini-3.5-flash', generationConfig: { responseMimeType: 'application/json' } }, { timeout: 60_000 });
    const result = await model.generateContent([{ text: SELECT_PROMPT }, { text: String(brief || '').slice(0, 6000) }]);
    answer = JSON.parse(result.response.text()) || {};
  } catch (err) {
    console.warn('[three] could not choose the skills:', err.message);
  }
  if (chosenMode !== 'on' && answer.use3d !== true) return { use3d: false, skills: [] };
  const chosen = Array.isArray(answer.skills)
    ? answer.skills.filter(name => Object.hasOwn(SKILLS, name) && name !== 'fundamentals') : [];
  return { use3d: true, skills: ['fundamentals', ...new Set(chosen.length ? chosen : ['animation'])].slice(0, MAX_SKILLS) };
}

const contract = (width, height) => `## 3D with Three.js: rules for this video
The video is rendered offline, frame by frame, by seeking to a time, on a computer without a GPU. The reference notes further down are written for interactive web apps: whenever they disagree with these rules, THESE RULES WIN.

1. Load Three.js only with this exact import map in <head>, before any module script:
${IMPORT_MAP}
Then use <script type="module"> with import * as THREE from 'three'; (addons from 'three/addons/...') and set window.THREE = THREE;
2. Use WebGLRenderer only. Never WebGPURenderer or TSL.
3. Draw only when asked, in a "hf-seek" listener. Never use requestAnimationFrame, setAnimationLoop, setTimeout, setInterval, THREE.Clock, THREE.Timer, Date.now or performance.now. Every position, rotation, color and opacity is computed from the time alone; never accumulate (no x += speed). For an AnimationMixer call mixer.setTime(t).
4. Never use Math.random(). Use a seeded generator:
function random(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
5. The size is fixed: renderer.setPixelRatio(1); renderer.setSize(${width}, ${height}, false); camera aspect ${width} / ${height}. No window.innerWidth, devicePixelRatio, resize listeners, controls or user input.
6. Each 3D scene has its own canvas as the first child of its section, with all text as normal HTML above it, animated with GSAP as usual (people edit that text; never draw text in WebGL):
<canvas id="three-0" width="${width}" height="${height}" style="position:absolute;inset:0;width:100%;height:100%"></canvas>
Use at most 4 canvases. Use alpha: true and no scene.background when footage or an image must show behind the 3D.
7. Scene times can be edited later, so read them from the section on every frame and animate with the time inside the scene. Follow this pattern:
const draws = { 'scene-0': t => { mesh.rotation.y = t * 0.7; renderer.render(scene, camera); } };
function renderAt(time) {
  for (const [id, draw] of Object.entries(draws)) {
    const section = document.getElementById(id), start = Number(section.dataset.start), duration = Number(section.dataset.duration);
    if (time >= start - 0.001 && time <= start + duration + 0.001) draw(Math.max(0, time - start));
  }
}
window.addEventListener('hf-seek', event => renderAt(event.detail.time));
renderAt(window.__hfThreeTime || 0);
8. Load no remote models, textures, fonts or environment maps: build geometry and textures in code. Images may come only from the local files listed in the request.
9. Effects must depend on the current frame only (bloom, vignette, color grading are fine; no afterimage, temporal antialiasing or feedback).
10. Budget: at most 20000 particles and 200 separate meshes (use InstancedMesh beyond that), shadow maps up to 1024, one bloom pass per canvas.
11. Keep the GSAP timeline in window.__timelines["main"] (a classic script) for the HTML elements.
12. Use only APIs that exist in three.js r186.
13. Text must stay easy to read. Plan one area for the text and another for the 3D subject: move the object or the camera target to the side or below the text (camera.setViewOffset shifts the picture without distorting it). Fit every important object inside the frame during the whole scene, at its largest size and from every camera angle; bars, models and labels must never cross the headline. Where particles or glow still pass behind text, dim them there or put a soft dark gradient between the canvas and the text.`;

/** Notes without the front matter and the parts that do not apply here. */
export const trimSkill = text => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
  .split(/^(?=## )/m).filter(section => !/^## (?:WebGPU and TSL|See Also)\b/.test(section)).join('').trim();

/** The prompt addition for writing Three.js: the rules, then the chosen notes. */
export async function threeGuide(skills, { width = 1280, height = 720 } = {}) {
  const notes = await Promise.all(skills.filter(name => Object.hasOwn(SKILLS, name))
    .map(async name => `### Reference: ${name}\n${trimSkill(await fs.readFile(new URL(`${name}.md`, SKILL_DIR), 'utf8'))}`));
  return `${contract(width, height)}\n\n## Three.js r186 reference notes (for the API only; the rules above always win)\n\n${notes.join('\n\n')}`;
}

/**
 * The guide for editing a composition: needed when it already uses Three.js, or
 * when the requested change asks for 3D. Empty otherwise.
 */
export async function threeEditGuide({ html, instruction, mode = 'auto' }) {
  const existing = usesThree(html);
  if (!existing && threeMode(mode) === 'off') return '';
  const selection = await selectThreeSkills({ brief: instruction, mode: existing ? 'on' : mode });
  if (!selection.use3d) return '';
  const root = findRoot(parseHtml(html).elements);
  return threeGuide(selection.skills, {
    width: Number(root?.attrs['data-width']) || 1280,
    height: Number(root?.attrs['data-height']) || 720,
  });
}
