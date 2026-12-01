import { useEffect, useState } from 'react';
import Modal from './Modal.jsx';
import { GEMINI_VOICES, RESOLUTIONS } from '../constants.js';
import VoiceSample from './VoiceSample.jsx';
import styles from './SettingsDialog.module.css';

const POSITION_LABELS = {
  'top-left': 'Sus stânga', 'top-center': 'Sus centru', 'top-right': 'Sus dreapta',
  'middle-left': 'Mijloc stânga', 'middle-center': 'Centru', 'middle-right': 'Mijloc dreapta',
  'bottom-left': 'Jos stânga', 'bottom-center': 'Jos centru', 'bottom-right': 'Jos dreapta',
};
const MAX_IMAGE_BYTES = 1024 * 1024;

// Mirrors the server placement on a 16:9 stage; margin is a share of the width.
function previewPosition({ position, margin, opacity }) {
  const [vertical, horizontal] = position.split('-');
  return {
    opacity,
    ...(horizontal === 'center' ? { left: '50%' } : { [horizontal]: `${margin}cqw` }),
    ...(vertical === 'middle' ? { top: '50%' } : { [vertical]: `${margin}cqw` }),
    transform: `translate(${horizontal === 'center' ? '-50%' : '0'},${vertical === 'middle' ? '-50%' : '0'})`,
  };
}

export default function SettingsDialog({ onClose, onSaved }) {
  const [data, setData] = useState(null);
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/settings').then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Setările nu au putut fi încărcate.');
      if (!cancelled) { setData(body); setSettings(body.settings); }
    }).catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, []);

  const mark = settings?.watermark, defaults = settings?.defaults;
  const setMark = changes => setSettings(current => ({ ...current, watermark: { ...current.watermark, ...changes } }));
  const setDefaults = changes => setSettings(current => ({ ...current, defaults: { ...current.defaults, ...changes } }));
  const setAi = changes => setSettings(current => ({ ...current, ai: { ...current.ai, ...changes } }));

  const chooseImage = event => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type) || file.size > MAX_IMAGE_BYTES) { setError('Alege o imagine PNG, JPEG, WebP sau SVG de maximum 1 MB.'); return; }
    const reader = new FileReader();
    reader.onload = () => { setError(''); setMark({ image: reader.result }); };
    reader.onerror = () => setError('Imaginea nu a putut fi citită.');
    reader.readAsDataURL(file);
  };

  const save = async () => {
    setSaving(true); setError('');
    try {
      const response = await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Salvarea a eșuat.');
      onSaved(body.settings);
    } catch (err) { setError(err.message); setSaving(false); }
  };

  const slider = (label, key, min, max, step, unit) => (
    <label className={styles.field}><span>{label} <b>{unit === 'opacity' ? `${Math.round(mark[key] * 100)}%` : `${mark[key]}%`}</b></span>
      <input type="range" min={min} max={max} step={step} value={mark[key]} onChange={e => setMark({ [key]: Number(e.target.value) })} />
    </label>
  );
  const resolution = defaults && `${defaults.width}x${defaults.height}`;

  return (
    <Modal title="Setări generale" onClose={onClose} actions={<button type="button" className={styles.save} onClick={save} disabled={!settings || saving}>{saving ? 'Se salvează…' : 'Salvează'}</button>}>
      <div className={styles.content}>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {!settings && !error && <p>Se încarcă…</p>}
        {settings && <>
          <section className={styles.section}>
            <h3>Watermark</h3>
            <label className={styles.check}><input type="checkbox" checked={mark.enabled} onChange={e => setMark({ enabled: e.target.checked })} /> Afișează watermark pe videoclipuri</label>
            <div className={styles.columns}>
              <fieldset className={styles.controls} disabled={!mark.enabled}>
                <div className={styles.segment} role="radiogroup" aria-label="Tip watermark">
                  {[['image', 'Imagine / logo'], ['text', 'Text']].map(([value, label]) => <label key={value}><input type="radio" name="watermark-type" checked={mark.type === value} onChange={() => setMark({ type: value })} /> {label}</label>)}
                </div>
                {mark.type === 'image' ? <>
                  <label className={styles.field}><span>Imagine proprie (maximum 1 MB)</span><input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={chooseImage} /></label>
                  {mark.image && <button type="button" className={styles.link} onClick={() => setMark({ image: null })}>Revino la logo-ul Cognitum</button>}
                  {slider('Lățime', 'imageWidth', 2, 60, 1)}
                </> : <>
                  <label className={styles.field}><span>Text afișat</span><input type="text" maxLength={120} value={mark.text} onChange={e => setMark({ text: e.target.value })} /></label>
                  <div className={styles.row}>
                    <label className={styles.field}><span>Font</span><select value={mark.fontFamily} onChange={e => setMark({ fontFamily: e.target.value })}>{data.fonts.map(font => <option key={font}>{font}</option>)}</select></label>
                    <label className={styles.field}><span>Culoare</span><input type="color" value={mark.textColor} onChange={e => setMark({ textColor: e.target.value })} /></label>
                  </div>
                  {slider('Mărime text', 'textSize', 1, 12, 0.5)}
                </>}
                {slider('Opacitate', 'opacity', 0.05, 1, 0.05, 'opacity')}
                {slider('Distanță față de margine', 'margin', 0, 15, 0.5)}
                <div className={styles.field}><span>Poziție: <b>{POSITION_LABELS[mark.position]}</b></span>
                  <div className={styles.grid}>{data.positions.map(position => <button type="button" key={position} aria-label={POSITION_LABELS[position]} aria-pressed={mark.position === position} onClick={() => setMark({ position })} />)}</div>
                </div>
              </fieldset>
              <div>
                <div className={styles.stage} aria-label="Previzualizare watermark">
                  {mark.enabled && <div className={styles.mark} style={previewPosition(mark)}>
                    {mark.type === 'image' ? <img src={mark.image || data.defaultLogo || ''} alt="Watermark" style={{ width: `${mark.imageWidth}cqw` }} />
                      : <span style={{ fontFamily: mark.fontFamily, color: mark.textColor, fontSize: `${mark.textSize}cqw` }}>{mark.text}</span>}
                  </div>}
                </div>
                <p className={styles.hint}>Se aplică la previzualizare și la randare. Pentru un MP4 deja generat, apasă „Randează din nou”.</p>
              </div>
            </div>
          </section>
          <section className={styles.section}>
            <h3>Generare cu AI</h3>
            <label className={styles.check}><input type="checkbox" checked={!!settings.ai?.visualCheck} onChange={e => setAi({ visualCheck: e.target.checked })} /> Verificare vizuală</label>
            <p className={styles.hint}>AI se uită la câte un cadru din fiecare scenă și corectează suprapunerile sau textele tăiate. Adaugă timp și consum de tokeni la fiecare generare și ajustare.</p>
          </section>
          <section className={styles.section}>
            <h3>Valori implicite pentru proiecte noi</h3>
            <div className={styles.row}>
              <label className={styles.field}><span>Durată (sec)</span><input type="number" min="1" max="120" value={defaults.duration} onChange={e => setDefaults({ duration: e.target.value })} /></label>
              <label className={styles.field}><span>Rezoluție</span><select value={resolution} onChange={e => { const [width, height] = e.target.value.split('x').map(Number); setDefaults({ width, height }); }}>{RESOLUTIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
              <VoiceSample voice={defaults.voiceName}><label className={styles.field}><span>Voce narator</span><select value={defaults.voiceName} onChange={e => setDefaults({ voiceName: e.target.value })}>{GEMINI_VOICES.map(voice => <option key={voice.name} value={voice.name}>{voice.name} — {voice.label}</option>)}</select></label></VoiceSample>
            </div>
          </section>
        </>}
      </div>
    </Modal>
  );
}
