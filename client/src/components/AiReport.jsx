import styles from './PreviewStage.module.css';

const number = value => Number(value || 0).toLocaleString('ro-RO');
const duration = seconds => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
const STEPS = {
  search_materials: 'Caută în Materiale', view_materials: 'Se uită la imagini', search_stock: 'Caută materiale noi', add_materials: 'Adaugă materiale',
  submit_plan: 'Planul scenelor', write_composition: 'Scrie compoziția', replace_text: 'Modifică un fragment', replace_scene: 'Rescrie o scenă',
  rewrite_document: 'Rescrie compoziția', check: 'Verificare', finish: 'Încheiere', visual_check: 'Verificare vizuală',
};
const ORIGINS = { upload: 'Materiale', website: 'de pe site', video_moment: 'din videoclip', stock: 'stock', pexels: 'Pexels', openverse: 'Openverse' };
// The arguments are shortened text, so only the telling value is read from them.
const detail = args => /"(?:query|name_starts_with|name_contains|scene_id)":\s*"([^"]*)"/.exec(args || '')?.[1];

/** What the AI did for this version: its steps, the materials it chose and what that cost. */
export default function AiReport({ seconds = 0, tokens, steps = [], materials = [], summary }) {
  return <details className={styles.narration}>
    <summary>Ce a făcut AI · {duration(seconds)} · {number(tokens?.total)} tokeni Gemini</summary>
    <div className={styles.report}>
      {summary && <p>{summary}</p>}
      {materials.length > 0 && <>
        <strong>Materiale folosite ({materials.length})</strong>
        <ul>{materials.map((item, index) => <li key={`${item.name}-${index}`}>{item.name} <small>{ORIGINS[item.origin] || item.origin}{item.reason ? ` · ${item.reason}` : ''}</small></li>)}</ul>
      </>}
      {steps.length > 0 && <>
        <strong>Pași ({steps.length})</strong>
        <ol>{steps.map((step, index) => <li key={index}>{STEPS[step.tool] || step.tool}{detail(step.args) ? <small> · {detail(step.args)}</small> : null}</li>)}</ol>
      </>}
      {tokens && <small>{number(tokens.calls)} apeluri · intrare {number(tokens.input)} · răspuns {number(tokens.output)} · gândire {number(tokens.thoughts)}{tokens.models ? ` · ${Object.keys(tokens.models).join(', ')}` : ''}</small>}
    </div>
  </details>;
}
