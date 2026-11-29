import { useState } from 'react';
import fields from '../SceneEditor.module.css';
import styles from './Editor.module.css';

/** Hand editing of the scene's HTML, or of the whole composition. */
export default function CodePanel({ sceneId, sceneSource, documentSource, stale, onApply, onClose }) {
  const [tab, setTab] = useState('scene');
  const [drafts, setDrafts] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const original = tab === 'scene' ? sceneSource : documentSource;
  const code = drafts[tab] ?? original ?? '';
  const changed = drafts[tab] !== undefined && drafts[tab] !== original;

  const apply = async () => {
    setBusy(true); setError('');
    try {
      await onApply(tab === 'scene' ? { type: 'setSceneCode', sceneId, code } : { type: 'setDocument', html: code });
      onClose();
    } catch (err) { setError(err.message); setBusy(false); }
  };
  const close = () => { if (!changed || window.confirm('Renunți la codul modificat?')) onClose(); };

  return <section className={styles.code} aria-label="Editor de cod">
    <header>
      <div className={styles.tabs} role="tablist" aria-label="Ce editezi">
        {[['scene', 'Scena'], ['document', 'Toată compoziția']].map(([key, label]) => <button type="button" role="tab" key={key} aria-selected={tab === key} onClick={() => { setTab(key); setError(''); }}>{label}</button>)}
      </div>
      <button type="button" className={fields.button} onClick={close}>Închide codul</button>
      <button type="button" className={fields.primary} disabled={!changed || busy || stale} onClick={apply}>{busy ? 'Se verifică…' : 'Aplică în previzualizare'}</button>
    </header>
    {error && <p className={fields.error} role="alert">{error}</p>}
    <p className={styles.hint}>{tab === 'scene' ? 'Secțiunea scenei. Timpii se schimbă pe timeline; scripturile sunt în „Toată compoziția”.' : 'HTML-ul complet, cu stiluri și animații. Durata schimbată pe timeline se aplică peste acest cod.'} La salvare, codul este încercat într-un browser.</p>
    <textarea aria-label="Cod HTML" spellCheck={false} wrap="off" value={stale ? 'Se actualizează…' : code} readOnly={stale} onChange={event => setDrafts(current => ({ ...current, [tab]: event.target.value }))}
      onKeyDown={event => event.stopPropagation()} />
  </section>;
}
