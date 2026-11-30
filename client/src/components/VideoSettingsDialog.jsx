import { Globe } from 'lucide-react';
import Modal from './Modal.jsx';
import { useTranslation } from '../i18n/useTranslation.jsx';
import { RESOLUTIONS, ART_STYLES } from '../constants.js';
import styles from './VideoSettingsDialog.module.css';

const FONTS = ['Arial', 'Georgia', 'Verdana', 'Tahoma', 'Trebuchet MS'];
const DIRECTION = [['audience', 'Public țintă', 'ex. manageri HR din România'], ['creativeStyle', 'Stil vizual', 'ex. cald, cinematic, minimalist'], ['creativeGoal', 'Obiectiv / mesaj', 'ex. cereri de ofertă']];

/** Settings of the opened version; changes apply to the next generation. */
export default function VideoSettingsDialog({ form, onChange, versionLabel, onClose }) {
  const { t } = useTranslation();
  const set = key => value => onChange(key, value);
  const resolution = `${form.width}x${form.height}`;

  return (
    <Modal title="Setări video" onClose={onClose} actions={<button type="button" className={styles.done} onClick={onClose}>Gata</button>}>
      <div className={styles.body}>
        <p className={styles.note}>{versionLabel ? `Pornesc de la ${versionLabel}. ` : ''}Modificările se aplică la următoarea generare; versiunile existente rămân neschimbate.</p>
        <section className={styles.section} aria-label="Direcție creativă">
          <strong>Direcție creativă</strong>
          <label className={styles.field}><span>Direcție vizuală</span>
            <select value={form.artStyle} onChange={event => set('artStyle')(event.target.value)} aria-describedby="art-hint">
              <option value="auto">Automată (alta la fiecare generare)</option>
              {ART_STYLES.map(style => <option key={style.id} value={style.id}>{style.label}</option>)}
              <option value="none">Fără (doar brief-ul)</option>
            </select>
          </label>
          <small id="art-hint">Cea automată nu se aplică dacă scrii un „Stil vizual” sau folosești identitatea unui site.</small>
          {DIRECTION.map(([key, label, placeholder]) => <label className={styles.field} key={key}><span>{label}</span>
            <input type="text" maxLength={500} value={form[key]} placeholder={placeholder} onChange={event => set(key)(event.target.value)} />
          </label>)}
        </section>
        <div className={styles.row}>
          <label className={styles.field}><span>{t('form.duration_label')}</span>
            <input type="text" inputMode="numeric" value={form.duration}
              onChange={event => { const value = event.target.value; if (value === '' || /^\d+$/.test(value)) set('duration')(value === '' ? '' : Math.min(120, Math.max(1, parseInt(value, 10)))); }}
              onBlur={event => { const number = parseInt(event.target.value, 10); set('duration')(Number.isNaN(number) ? 10 : Math.min(120, Math.max(1, number))); }} />
          </label>
          <label className={styles.field}><span>{t('form.resolution_label')}</span>
            <select value={resolution} onChange={event => { const [width, height] = event.target.value.split('x').map(Number); set('width')(width); set('height')(height); }}>
              {!RESOLUTIONS.some(item => item.value === resolution) && <option value={resolution}>{form.width}×{form.height}</option>}
              {RESOLUTIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
        </div>
        <div className={styles.row}>
          <div className={styles.field}><span>Culoare proiect</span>
            <div className={styles.color}>
              <label className={styles.check}><input type="checkbox" checked={!!form.brandColor} onChange={event => set('brandColor')(event.target.checked ? '#7667e8' : '')} /><span>Impusă</span></label>
              {form.brandColor ? <input type="color" aria-label="Culoare proiect" value={form.brandColor} onChange={event => set('brandColor')(event.target.value)} /> : <small>automată</small>}
            </div>
          </div>
          <label className={styles.field}><span>Font proiect</span><select value={form.brandFont} onChange={event => set('brandFont')(event.target.value)}><option value="">Automat</option>{FONTS.map(font => <option key={font}>{font}</option>)}</select></label>
        </div>

        <section className={styles.section}>
          <label className={styles.check}><input type="checkbox" checked={form.useWebsite} onChange={event => set('useWebsite')(event.target.checked)} /><Globe size={16} /><span>{t('form.website_extract')}</span></label>
          {form.useWebsite && <>
            <label className={styles.field}><span>{t('form.website_url_label')}</span><input type="url" value={form.sourceUrl} placeholder={t('form.website_url_placeholder')} onChange={event => set('sourceUrl')(event.target.value)} /></label>
            <small>La generare, imaginile de pe site (logo, capturi, fotografii) se salvează în „Materiale”.</small>
          </>}
        </section>

        <label className={styles.field}><span>Efecte 3D</span>
          <select value={form.threeD} onChange={event => set('threeD')(event.target.value)} aria-describedby="three-hint">
            <option value="auto">Automat (când brief-ul le cere)</option>
            <option value="on">Mereu</option>
            <option value="off">Niciodată</option>
          </select>
        </label>
        <p id="three-hint" className={styles.note}>Scenele 3D (Three.js) se generează și se randează mai lent.</p>
      </div>
    </Modal>
  );
}
