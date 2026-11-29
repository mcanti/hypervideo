import { useEffect, useRef, useState } from 'react';
import Modal from './Modal.jsx';
import styles from './NewProjectDialog.module.css';

export default function NewProjectDialog({ onCreate, onClose }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);
  // Runs after the dialog focuses itself, so typing can start at once.
  useEffect(() => { input.current.focus(); }, []);

  const submit = async event => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true); setError('');
    try { await onCreate(name.trim()); }
    catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal narrow title="Proiect nou" onClose={onClose}>
      <form className={styles.form} onSubmit={submit}>
        <label><span>Numele proiectului</span>
          <input ref={input} value={name} onChange={event => setName(event.target.value)} maxLength={200} placeholder="ex. Campanie de toamnă" />
        </label>
        {error && <p role="alert">{error}</p>}
        <div>
          <button type="button" onClick={onClose}>Renunță</button>
          <button type="submit" disabled={!name.trim() || busy}>{busy ? 'Se creează…' : 'Creează proiect'}</button>
        </div>
      </form>
    </Modal>
  );
}
