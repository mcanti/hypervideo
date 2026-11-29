import { Volume2 } from 'lucide-react';
import { useTranslation } from '../i18n/useTranslation.jsx';
import { GEMINI_VOICES } from '../constants.js';
import VoiceSample from './VoiceSample.jsx';
import styles from './NarrationSettings.module.css';

/** Narration of the next generation; finished versions are edited in the timeline. */
export default function NarrationSettings({ form, onChange }) {
  const { t } = useTranslation();
  return (
    <section className={styles.panel} aria-label="Narare pentru următoarea generare">
      <h3>Narare pentru următoarea generare</h3>
      <label className={styles.check}><input type="checkbox" checked={form.useAudio} onChange={event => onChange('useAudio', event.target.checked)} /><Volume2 size={16} /><span>{t('form.audio_narration')}</span></label>
      {form.useAudio && <>
        <label className={styles.field}><span>Textul rostit (sau indicații din care AI scrie textul)</span>
          <textarea rows={5} value={form.audioPrompt} placeholder={t('form.audio_placeholder')} onChange={event => onChange('audioPrompt', event.target.value)} />
        </label>
        <label className={styles.field}><span>Cum să sune (nu se rostește)</span>
          <input type="text" maxLength={600} value={form.narrationStyle} placeholder="ex. voce caldă și profesionistă, ritm moderat" onChange={event => onChange('narrationStyle', event.target.value)} />
        </label>
        <VoiceSample voice={form.voiceName}>
          <label className={styles.field}><span>{t('form.voice_label')}</span>
            <select value={form.voiceName} onChange={event => onChange('voiceName', event.target.value)}>{GEMINI_VOICES.map(voice => <option key={voice.name} value={voice.name}>{voice.name} — {voice.label}</option>)}</select>
          </label>
        </VoiceSample>
      </>}
    </section>
  );
}
