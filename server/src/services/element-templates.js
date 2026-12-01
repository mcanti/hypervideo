/** The elements the editor can add. Sizes follow the frame, so they fit any format. */
const ACCENT = '#7667e8';
export const EMOJI = ['⭐', '✅', '❌', '🚀', '🔥', '💡', '🎯', '❤️', '👉', '👍', '📱', '📅', '🏆', '⚡', '💬', '🔒'];

// Outlines of the shapes drawn with clip-path, so colour and gradient work as on any box.
const POLYGONS = {
  triangle: ['Triunghi', '50% 0, 100% 100%, 0 100%'],
  diamond: ['Romb', '50% 0, 100% 50%, 50% 100%, 0 50%'],
  star: ['Stea', '50% 0, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%'],
  arrow: ['Săgeată', '0 30%, 62% 30%, 62% 0, 100% 50%, 62% 100%, 62% 70%, 0 70%'],
};

/**
 * The markup of a new element, centred in a `width`×`height` frame. `color` is a
 * text colour that can be read on the scene. Returns null for an unknown kind.
 */
export function elementMarkup(kind, { id, width, height, color = '#ffffff', emoji }) {
  const unit = Math.min(width, height) / 720;
  const px = value => `${Math.round(value * unit)}px`;
  const centred = (w, h) => `position:absolute;left:${Math.round((width - w) / 2)}px;top:${Math.round((height - h) / 2)}px;width:${Math.round(w)}px;z-index:30;`;
  const sized = (w, h) => `${centred(w, h)}height:${Math.round(h)}px;`;
  const font = (size, weight, more = '') => `font-family:'Arial', sans-serif;font-size:${px(size)};font-weight:${weight};line-height:1.25;color:${color};${more}`;
  const wide = width * 0.8, block = (tag, name, style, content) => `<${tag} data-edit-id="${id}" data-edit-name="${name}" style="${style}">${content}</${tag}>`;
  const text = (tag, name, size, weight, h, content) => block(tag, name, `${centred(wide, h * unit)}margin:0;text-align:center;${font(size, weight)}`, content);
  const pill = (name, label, size, w, h) => block('div', name, `${sized(w * unit, h * unit)}display:flex;align-items:center;justify-content:center;border-radius:999px;background:${ACCENT};${font(size, 700).replace(`color:${color};`, 'color:#ffffff;')}`, label);
  const shape = (name, w, h, more) => block('div', name, `${sized(w * unit, h * unit)}background:${ACCENT};${more}`, '');

  switch (kind) {
    case 'text': return text('div', 'Text', 48, 700, 60, 'Text nou');
    case 'heading': return text('h1', 'Titlu', 72, 800, 90, 'Titlu nou');
    case 'subheading': return text('h2', 'Subtitlu', 44, 700, 56, 'Subtitlu nou');
    case 'paragraph': return text('p', 'Paragraf', 30, 400, 76, 'Scrie aici textul paragrafului.');
    case 'list': return block('ul', 'Listă', `${centred(wide, 160 * unit)}margin:0;padding-left:${px(44)};text-align:left;${font(34, 500, 'line-height:1.6;')}`, '<li>Primul punct</li><li>Al doilea punct</li><li>Al treilea punct</li>');
    case 'quote': return block('blockquote', 'Citat', `${centred(wide, 120 * unit)}margin:0;padding:${px(12)} ${px(28)};border-left:${px(8)} solid ${ACCENT};text-align:left;${font(40, 600, 'font-style:italic;')}`, '„Scrie aici citatul.”');
    case 'stat': return block('div', 'Cifră mare', `${centred(wide, 220 * unit)}display:flex;flex-direction:column;align-items:center;gap:${px(8)};`,
      `<div style="${font(150, 900, 'line-height:1;')}">100</div><p style="margin:0;${font(30, 500)}">descrierea cifrei</p>`);
    case 'badge': return pill('Etichetă', 'ETICHETĂ', 26, 260, 58);
    case 'button': return pill('Buton', 'Află mai mult', 34, 380, 88);
    case 'rect': return shape('Dreptunghi', 360, 220, `border-radius:${px(16)};`);
    case 'circle': return shape('Cerc', 220, 220, 'border-radius:50%;');
    case 'line': return shape('Linie', 420, 8, `border-radius:${px(4)};`);
    // Drawn just under other new elements, so they stay visible when placed over it.
    case 'container': return block('div', 'Container', `${sized(wide, height * 0.34).replace('z-index:30;', 'z-index:29;')}box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${px(16)};padding:${px(24)};border-radius:${px(20)};background:rgba(127, 127, 127, 0.22);`, '');
    case 'card': return block('div', 'Card', `${centred(wide, 220 * unit)}box-sizing:border-box;display:flex;flex-direction:column;gap:${px(14)};padding:${px(32)};border-radius:${px(24)};background:#ffffff;box-shadow:0 18px 45px rgba(0, 0, 0, 0.25);text-align:left;`,
      `<h3 style="margin:0;${font(40, 800).replace(`color:${color};`, 'color:#111827;')}">Titlul cardului</h3><p style="margin:0;${font(28, 400).replace(`color:${color};`, 'color:#374151;')}">Text scurt care explică ideea.</p>`);
    case 'emoji': return EMOJI.includes(emoji) ? block('div', 'Pictogramă', `${centred(200 * unit, 170 * unit)}text-align:center;font-size:${px(130)};line-height:1.2;`, emoji) : null;
    default: {
      if (!Object.hasOwn(POLYGONS, kind)) return null;
      const [name, points] = POLYGONS[kind];
      return shape(name, kind === 'arrow' ? 300 : 220, kind === 'arrow' ? 160 : 220, `clip-path:polygon(${points});`);
    }
  }
}
