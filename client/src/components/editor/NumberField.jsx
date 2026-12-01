import { useState } from 'react';
import fields from '../SceneEditor.module.css';

export default function NumberField({ label, value, step = 1, min, max, unit = '', disabled = false, onValue }) {
  // Keeps what is being typed, such as a lone minus sign.
  const [typed, setTyped] = useState(null);
  return <label className={fields.field}><span>{label}</span>
    <input type="number" step={step} min={min} max={max} value={typed ?? value} placeholder="auto" disabled={disabled}
      onChange={event => { setTyped(event.target.value); const parsed = parseFloat(event.target.value); if (Number.isFinite(parsed) && (min === undefined || parsed >= min) && (max === undefined || parsed <= max)) onValue(`${parsed}${unit}`); }}
      onBlur={() => setTyped(null)} />
  </label>;
}
