/**
 * Art directions give each video its own look. Left alone, the model settles on
 * one (dark, centred text, translucent cards), so a direction is chosen for it.
 * The ids and names are repeated in client/src/constants.js.
 */
export const DIRECTIONS = [
  { id: 'editorial', label: 'Revistă editorială', brief: 'Warm light paper background, near-black ink and one vivid accent. "Fraunces" for headlines with "Inter" for text. Asymmetric magazine grid, left aligned, thin rules, very large numbers as section markers. Motion: rules draw in, headlines are revealed by a clip-path from their baseline.' },
  { id: 'brutalist', label: 'Brutalist', brief: 'Flat saturated colour fields that change from scene to scene, thick black borders, no gradients, shadows or rounded corners. "Archivo Black" with "Space Mono". Huge words that bleed off the edges, blocks that collide. Motion: hard slides and snaps (power4.out, expo.out).' },
  { id: 'swiss', label: 'Grilă elvețiană', brief: 'Off-white, black and one signal red or cobalt. "Inter Tight" in heavy and regular weights. A strict visible grid, flush left, generous empty space, circles and bars as the only ornaments. Motion: precise slides along grid lines, one element at a time.' },
  { id: 'poster', label: 'Afiș tipografic', brief: 'One bold background colour with two contrasting inks. "Anton" with "Work Sans". Monumental stacked type filling the frame, some words rotated or outlined, no cards. Motion: word by word, scale punches and overshoot (back.out).' },
  { id: 'cinematic', label: 'Cinematografic', brief: 'Full-bleed imagery or deep tonal fields, letterbox bars, restrained warm highlights. "Cormorant Garamond" with "Montserrat" in small spaced capitals. Lower-third captions and off-centre titles. Motion: slow push-ins across the whole scene, soft focus reveals.' },
  { id: 'data', label: 'Infografic', brief: 'Cool light grey with two data colours. "IBM Plex Sans" with "IBM Plex Mono". Charts, timelines and diagrams drawn with inline SVG carry the story; big figures only when the brief gives them. Motion: bars grow, lines draw, nodes connect.' },
  { id: 'collage', label: 'Colaj de hârtie', brief: 'Cream paper, torn-edged colour blocks, tape strips, tilted photos, hand-drawn SVG underlines and arrows. "Caveat" for notes with "DM Sans". Overlapping layers, nothing perfectly aligned. Motion: pieces drop and settle with a slight rotation.' },
  { id: 'gradient', label: 'Gradient luminos', brief: 'Bright flowing colour meshes (for example coral, violet, sky) with large soft shapes. "Syne" with "Manrope". Oversized headlines against open space, pill shapes. Motion: shapes drift and morph slowly, text floats up in staggers.' },
  { id: 'blueprint', label: 'Plan tehnic', brief: 'Deep blue drafting grid with thin cyan and white lines; callout leaders, brackets and tick marks drawn as shapes, never filled with made-up codes or figures. "Space Grotesk" with "JetBrains Mono". Diagram-like layouts that connect the points of the brief. Motion: strokes draw, labels type in step by step.' },
  { id: 'retro', label: 'Retro anii ’70', brief: 'Mustard, terracotta, olive and cream. "DM Serif Display" with "Karla". Concentric arcs, sunbursts and rounded stripes in SVG, centred or arched compositions. Motion: arcs sweep in, type bounces gently.' },
];
const RECENT = 5;
export const findDirection = id => DIRECTIONS.find(item => item.id === id) || null;

/**
 * The direction of a new video: the one asked for, or in `auto` one that was not
 * used lately. Null leaves the look to the brief: when `none` is asked for, or
 * the person described a style or uses a website's identity (`ownLook`).
 */
export function chooseDirection({ style = 'auto', ownLook = false, recent = [], random = Math.random } = {}) {
  if (style !== 'auto') return findDirection(style);
  if (ownLook) return null;
  const used = new Set(recent.slice(0, RECENT));
  const free = DIRECTIONS.filter(item => !used.has(item.id));
  return free[Math.floor(random() * free.length)];
}
