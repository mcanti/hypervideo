import { useEffect, useState } from 'react';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, BringToFront, Copy, CornerLeftUp, Italic, SendToBack, Trash2 } from 'lucide-react';
import { appearanceOf } from './previewDom.js';
import { pendingAnimation, pendingStyle, pendingText } from './useElementEdits.js';
import fields from '../SceneEditor.module.css';
import styles from './Editor.module.css';

export const KINDS = { scene: 'Scena (fundal)', text: 'Text', image: 'Imagine', video: 'Video', canvas: 'Desen 3D', shape: 'Grafică', box: 'Container' };
export const ANIMATION_LABELS = [['original', 'Cea originală'], ['none', 'Fără animație'], ['fade', 'Apariție lină'], ['from-bottom', 'Urcă de jos'], ['from-top', 'Coboară de sus'], ['from-left', 'Intră din stânga'], ['from-right', 'Intră din dreapta'], ['zoom', 'Se mărește'], ['pop', 'Sare în cadru']];
const GRADIENTS = [['Violet', 'linear-gradient(135deg, #4c3fb5, #17142b)'], ['Albastru', 'linear-gradient(135deg, #0f4c81, #0b0d17)'], ['Apus', 'linear-gradient(135deg, #ff8a4c, #7b2ff7)'], ['Verde', 'linear-gradient(135deg, #0f766e, #07120f)']];
const SHADOWS = [['none', 'Fără'], ['0 4px 14px rgba(0, 0, 0, 0.3)', 'Discretă'], ['0 18px 45px rgba(0, 0, 0, 0.55)', 'Puternică'], ['0 0 30px rgba(130, 113, 244, 0.8)', 'Strălucire']];
const TABS = [['content', 'Conținut'], ['style', 'Stil'], ['position', 'Poziție'], ['animation', 'Animație']];

const textLabel = tag => /^h[1-6]$/.test(tag) ? 'Titlu' : tag === 'p' ? 'Paragraf' : 'Text';
const number = value => { const parsed = parseFloat(value); return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : ''; };
/** `rgb(…)` or `#abc` as the `#rrggbb` a colour input understands. */
export function toHex(color = '') {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  if (short) return `#${short.slice(1).map(part => part + part).join('')}`;
  if (/^#[0-9a-f]{6}/i.test(color)) return color.slice(0, 7);
  const parts = /rgba?\(([^)]+)\)/.exec(color)?.[1].split(',').map(part => parseFloat(part));
  if (!parts || parts[3] === 0) return '#000000';
  return `#${parts.slice(0, 3).map(part => Math.round(part).toString(16).padStart(2, '0')).join('')}`;
}

function NumberField({ label, value, step = 1, min, max, unit = '', onValue }) {
  // Keeps what is being typed, such as a lone minus sign.
  const [typed, setTyped] = useState(null);
  return <label className={fields.field}><span>{label}</span>
    <input type="number" step={step} min={min} max={max} value={typed ?? value} placeholder="auto"
      onChange={event => { setTyped(event.target.value); const parsed = parseFloat(event.target.value); if (Number.isFinite(parsed) && (min === undefined || parsed >= min) && (max === undefined || parsed <= max)) onValue(`${parsed}${unit}`); }}
      onBlur={() => setTyped(null)} />
  </label>;
}

/** Everything that can be changed on the selected element. */
export default function ElementInspector({ element, scene, ops, player, revision, fonts, assets, onChange, onSelect, onDuplicate, onDelete }) {
  const [tab, setTab] = useState(element.kind === 'scene' ? 'style' : 'content');
  const [look, setLook] = useState(null);
  useEffect(() => { setTab(element.kind === 'scene' ? 'style' : 'content'); }, [element.id]);
  // The preview knows the styles that come from style sheets.
  useEffect(() => {
    const read = () => setLook(appearanceOf(player, element.id));
    read();
    player?.addEventListener?.('ready', read);
    const timer = setTimeout(read, 600);
    return () => { clearTimeout(timer); player?.removeEventListener?.('ready', read); };
  }, [player, element.id, revision]);

  const own = { ...element.style, ...pendingStyle(ops, element.id) };
  const value = property => own[property] ?? look?.[property] ?? '';
  const style = styles_ => onChange({ type: 'setStyle', id: element.id, styles: styles_ });
  const [x = '0px', y = '0px'] = (own.translate || '0px 0px').split(/\s+/);
  const family = (value('font-family').split(',')[0] || '').replace(/["']/g, '').trim();
  const hasText = element.kind === 'text' || element.kind === 'box';
  const isMedia = element.kind === 'image' || element.kind === 'video';
  const z = Number(value('z-index')) || 0;
  // Ordering needs a positioned element; relative keeps it where it is.
  const inFlow = value('position') === 'static' ? { position: 'relative' } : {};
  const animation = pendingAnimation(ops, element.id) ?? element.anim;
  const animationType = animation?.type || 'original';
  const setAnimation = changes => {
    const next = { type: animationType, at: animation?.at ?? 0.2, duration: animation?.duration ?? 0.6, ...changes };
    onChange({ type: 'setAnimation', id: element.id, animation: next.type === 'original' ? null : next });
  };
  const place = (column, row) => {
    const share = look?.share || { width: 40, height: 20 };
    const at = (slot, size) => Math.round([5, (100 - size) / 2, 95 - size][slot] * 10) / 10;
    style({ left: `${at(column, share.width)}%`, top: `${at(row, share.height)}%`, translate: '0px 0px' });
  };

  return <>
    <div className={fields.inspectorHeader}><strong>{KINDS[element.kind]}</strong>
      <div>
        {element.parentId && <button type="button" className={fields.iconButton} title="Selectează containerul" aria-label="Selectează containerul" onClick={() => onSelect(element.parentId)}><CornerLeftUp size={14} /></button>}
        {element.kind !== 'scene' && element.kind !== 'canvas' && <button type="button" className={fields.iconButton} title="Duplică" aria-label="Duplică elementul" onClick={onDuplicate}><Copy size={14} /></button>}
        {element.kind !== 'scene' && <button type="button" className={`${fields.iconButton} ${styles.remove}`} title="Șterge (Delete)" aria-label="Șterge elementul" onClick={onDelete}><Trash2 size={14} /></button>}
      </div>
    </div>
    <div className={styles.tabs} role="tablist" aria-label="Proprietăți element">
      {TABS.map(([key, label]) => <button type="button" role="tab" key={key} aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>)}
    </div>

    {tab === 'content' && <>
      {element.texts.map(text => <label className={fields.field} key={`${element.id}:${text.index}`}><span>{textLabel(element.tag)}{element.texts.length > 1 ? ` (partea ${text.index + 1})` : ''}</span>
        <textarea rows={3} maxLength={2000} value={pendingText(ops, element.id, text.index) ?? text.value} onChange={event => onChange({ type: 'setText', id: element.id, index: text.index, value: event.target.value })} />
      </label>)}
      {isMedia && <label className={fields.field}><span>Înlocuiește cu alt material</span>
        <select value="" onChange={event => event.target.value && onChange({ type: 'setSource', id: element.id, assetId: event.target.value })}>
          <option value="">{element.src.split('/').pop() || 'Alege…'}</option>
          {assets.filter(asset => asset.kind === element.kind).map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </select>
      </label>}
      {element.kind === 'canvas' && <p className={fields.muted}>Desenul 3D este produs de un script: îl poți muta, redimensiona sau ascunde ca întreg. Detaliile se schimbă din „Cod” sau cu Ajustare AI.</p>}
      {!element.texts.length && !isMedia && element.kind !== 'canvas' && <p className={fields.muted}>Elementul nu are text propriu. Alege un element din interior sau schimbă-i stilul.</p>}
    </>}

    {tab === 'style' && <>
      {hasText && <>
        <label className={fields.field}><span>Font</span>
          <select value={fonts.includes(family) ? family : ''} onChange={event => event.target.value && style({ 'font-family': event.target.value })}>
            {!fonts.includes(family) && <option value="">{family || 'Implicit'}</option>}
            {fonts.map(font => <option key={font}>{font}</option>)}
          </select>
        </label>
        <div className={styles.pair}>
          <NumberField label="Mărime (px)" min={4} max={500} unit="px" value={number(value('font-size'))} onValue={size => style({ 'font-size': size })} />
          <label className={fields.field}><span>Grosime</span>
            <select value={{ normal: '400', bold: '700' }[value('font-weight')] || value('font-weight')} onChange={event => style({ 'font-weight': event.target.value })}>
              {!value('font-weight') && <option value="">Implicit</option>}
              {[300, 400, 500, 600, 700, 800, 900].map(weight => <option key={weight} value={String(weight)}>{weight}</option>)}
            </select>
          </label>
        </div>
        <div className={styles.toolbar} role="group" aria-label="Aspect text">
          {[['left', AlignLeft, 'Stânga'], ['center', AlignCenter, 'Centru'], ['right', AlignRight, 'Dreapta'], ['justify', AlignJustify, 'Egal']].map(([align, Icon, label]) =>
            <button type="button" key={align} aria-label={`Aliniere: ${label}`} aria-pressed={value('text-align') === align} onClick={() => style({ 'text-align': align })}><Icon size={14} /></button>)}
          <button type="button" aria-label="Italic" aria-pressed={value('font-style') === 'italic'} onClick={() => style({ 'font-style': value('font-style') === 'italic' ? 'normal' : 'italic' })}><Italic size={14} /></button>
          <button type="button" aria-label="Majuscule" aria-pressed={value('text-transform') === 'uppercase'} onClick={() => style({ 'text-transform': value('text-transform') === 'uppercase' ? 'none' : 'uppercase' })}>AA</button>
        </div>
        <div className={styles.pair}>
          <label className={fields.field}><span>Culoare text</span><input type="color" value={toHex(value('color'))} onChange={event => style({ color: event.target.value })} /></label>
          <NumberField label="Spațiere litere (px)" min={-20} max={100} step={0.5} unit="px" value={number(value('letter-spacing'))} onValue={spacing => style({ 'letter-spacing': spacing })} />
        </div>
      </>}
      {!isMedia && element.kind !== 'canvas' && <>
        <label className={fields.field}><span>Fundal{(own.background ?? look?.['background-color']) === 'none' || /^rgba\(.*, 0\)$/.test(own.background ?? look?.['background-color'] ?? '') ? ' (fără)' : ''}</span><input type="color" value={toHex(own.background || look?.['background-color'])} onChange={event => style({ background: event.target.value })} /></label>
        <div className={fields.chips} role="group" aria-label="Fundaluri">
          <button type="button" onClick={() => style({ background: 'none' })}>Fără</button>
          {GRADIENTS.map(([label, gradient]) => <button type="button" key={label} aria-pressed={own.background === gradient} onClick={() => style({ background: gradient })}><i className={styles.swatch} style={{ background: gradient }} />{label}</button>)}
        </div>
      </>}
      {element.kind !== 'scene' && <>
        <label className={fields.field}><span>Opacitate: {Math.round((value('opacity') === '' ? 1 : Number(value('opacity'))) * 100)}%</span>
          <input type="range" min="0" max="1" step="0.05" value={value('opacity') === '' ? 1 : value('opacity')} onChange={event => style({ opacity: String(Number(event.target.value)) })} />
        </label>
        <div className={styles.pair}>
          <NumberField label="Colțuri rotunde (px)" min={0} max={2000} unit="px" value={number(value('border-radius'))} onValue={radius => style({ 'border-radius': radius })} />
          <label className={fields.field}><span>Umbră</span>
            <select value={own['box-shadow'] ?? ''} onChange={event => event.target.value && style({ 'box-shadow': event.target.value })}>
              <option value="">Neschimbată</option>{SHADOWS.map(([shadow, label]) => <option key={label} value={shadow}>{label}</option>)}
            </select>
          </label>
        </div>
        <div className={styles.pair}>
          <NumberField label="Contur (px)" min={0} max={100} unit="px" value={number(own.border)} onValue={width => style({ border: width === '0px' ? 'none' : `${width} solid ${toHex(own.border?.split(' ')[2] || '#ffffff')}` })} />
          <label className={fields.field}><span>Culoare contur</span><input type="color" value={toHex(own.border?.split(' ')[2] || '#ffffff')} onChange={event => style({ border: `${number(own.border) || 2}px solid ${event.target.value}` })} /></label>
        </div>
      </>}
      {isMedia && <label className={fields.field}><span>Încadrare</span>
        <select value={value('object-fit')} onChange={event => style({ 'object-fit': event.target.value })}><option value="cover">Umple (taie marginile)</option><option value="contain">Întreg</option><option value="fill">Întins</option></select>
      </label>}
    </>}

    {tab === 'position' && (element.kind === 'scene' ? <p className={fields.muted}>Scena ocupă tot cadrul. Durata se schimbă pe timeline.</p> : <>
      <div className={styles.pair}>
        <NumberField label="Mutare orizontală (px)" step={5} value={number(x)} onValue={next => style({ translate: `${next}px ${y}` })} />
        <NumberField label="Mutare verticală (px)" step={5} value={number(y)} onValue={next => style({ translate: `${x} ${next}px` })} />
      </div>
      <div className={styles.pair}>
        <NumberField label="Lățime (px)" min={1} max={8000} step={10} unit="px" value={own.width?.endsWith('px') ? number(own.width) : ''} onValue={width => style({ width })} />
        <NumberField label="Înălțime (px)" min={1} max={8000} step={10} unit="px" value={own.height?.endsWith('px') ? number(own.height) : ''} onValue={height => style({ height })} />
      </div>
      <div className={styles.pair}>
        <NumberField label="Scară (%)" min={5} max={900} step={5} value={own.scale ? Math.round(Number(own.scale) * 100) : 100} onValue={next => style({ scale: String(Math.round(Number(next)) / 100) })} />
        <NumberField label="Rotire (grade)" min={-360} max={360} step={5} unit="deg" value={number(own.rotate) || 0} onValue={rotate => style({ rotate })} />
      </div>
      {value('position') === 'absolute' && <>
        <span className={styles.caption}>Așază în cadru</span>
        <div className={styles.presets} role="group" aria-label="Poziție în cadru">
          {['Sus', 'Mijloc', 'Jos'].flatMap((vertical, row) => ['stânga', 'centru', 'dreapta'].map((horizontal, column) =>
            <button type="button" key={`${row}${column}`} aria-label={`${vertical} ${horizontal}`} title={`${vertical} ${horizontal}`} onClick={() => place(column, row)}><i /></button>))}
        </div>
      </>}
      <div className={styles.toolbar} role="group" aria-label="Ordine">
        <button type="button" onClick={() => style({ 'z-index': String(Math.min(9999, z + 10)), ...inFlow })}><BringToFront size={14} /> Mai în față</button>
        <button type="button" onClick={() => style({ 'z-index': String(Math.max(-999, z - 10)), ...inFlow })}><SendToBack size={14} /> Mai în spate</button>
      </div>
    </>)}

    {tab === 'animation' && <>
      <label className={fields.field}><span>Cum apare</span>
        <select value={animationType} onChange={event => setAnimation({ type: event.target.value })}>{ANIMATION_LABELS.map(([type, label]) => <option key={type} value={type}>{label}</option>)}</select>
      </label>
      {animationType !== 'original' && animationType !== 'none' && <div className={styles.pair}>
        <NumberField label="Începe la (s în scenă)" min={0} max={Math.max(0, scene?.duration ?? 120)} step={0.1} value={animation.at} onValue={at => setAnimation({ at: Number(at) })} />
        <NumberField label="Durează (s)" min={0.05} max={10} step={0.1} value={animation.duration} onValue={duration => setAnimation({ duration: Number(duration) })} />
      </div>}
      <p className={fields.muted}>{animationType === 'original' ? 'Elementul păstrează animația cu care a fost generat.' : 'Animația aleasă înlocuiește cea originală a acestui element. Redă scena pentru a o vedea.'}</p>
    </>}
  </>;
}
