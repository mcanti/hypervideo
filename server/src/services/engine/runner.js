/**
 * The tool loop: the model calls tools, the server runs them and answers, until
 * a tool says the job is done. A tool failure is told to the model, so it can
 * try something else.
 */
import { interact, userInput } from './gemini.js';

const typeOf = value => Array.isArray(value) ? 'array' : value === null ? 'null' : Number.isInteger(value) ? 'integer' : typeof value;

/** The first way `value` breaks a (small) JSON schema, or null. */
export function schemaError(schema, value, name = 'arguments') {
  const type = typeOf(value);
  if (schema.type && !(schema.type === type || (schema.type === 'number' && type === 'integer'))) return `${name} must be of type ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${name} must be one of: ${schema.enum.join(', ')}`;
  if (type === 'array' && schema.items) for (const [index, item] of value.entries()) { const error = schemaError(schema.items, item, `${name}[${index}]`); if (error) return error; }
  if (type === 'object') {
    for (const key of schema.required || []) if (value[key] === undefined) return `${name}.${key} is required`;
    for (const [key, item] of Object.entries(value)) {
      if (!schema.properties?.[key]) continue;
      const error = schemaError(schema.properties[key], item, `${name}.${key}`);
      if (error) return error;
    }
  }
  return null;
}

/**
 * `tools` maps a name to `{ description, parameters, run(args, { turn, last }) }`. `run` returns
 * `{ text?, image?, done? }`. The `finish` tool is the only one left on the last
 * turn. Returns `{ value, turns }` with what `done` carried.
 */
export async function runTools({ phase, model, system, input, tools, finish, maxTurns = 8, signal, meter, trace, thinking, timeoutMs, onCall, onTurn }) {
  const history = Array.isArray(input) ? [...input] : [userInput(input)];
  const declarations = Object.entries(tools).map(([name, { description, parameters }]) => ({ type: 'function', name, description, parameters }));
  for (let turn = 1; turn <= maxTurns; turn++) {
    const last = turn === maxTurns || !!meter?.near?.();
    await onTurn?.(turn);
    const answer = await interact({ model, system, input: history, tools: declarations, signal, meter, thinking, timeoutMs,
      toolChoice: last ? { allowed_tools: { mode: 'any', tools: [finish] } } : 'any' });
    history.push(...answer.steps);
    if (!answer.calls.length) { history.push(userInput(`Use the tools. When the work is complete call ${finish}.`)); continue; }
    let done;
    for (const call of answer.calls) {
      const started = Date.now();
      let outcome, failed = false;
      try {
        const tool = Object.hasOwn(tools, call.name) ? tools[call.name] : null;
        if (!tool) throw new Error(`There is no tool named ${call.name}.`);
        const error = schemaError(tool.parameters, call.arguments || {});
        if (error) throw new Error(`Invalid arguments: ${error}.`);
        await onCall?.(call.name, call.arguments || {});
        // After the job is finished, further calls of the same turn change nothing.
        outcome = done === undefined ? await tool.run(call.arguments || {}, { turn, last }) : { text: 'Ignored: the work is already finished.' };
      } catch (err) {
        if (signal?.aborted) throw err;
        failed = true; outcome = { text: `ERROR: ${err.message}` };
      }
      if (outcome.done !== undefined) done = outcome.done;
      trace?.step(phase, call.name, call.arguments || {}, outcome.text || 'done', Date.now() - started);
      history.push({ type: 'function_result', name: call.name, call_id: call.id, ...(failed ? { is_error: true } : {}),
        result: [{ type: 'text', text: outcome.text || 'Done.' }, ...(outcome.image ? [{ type: 'image', mime_type: 'image/jpeg', data: outcome.image.toString('base64') }] : [])] });
    }
    if (done !== undefined) return { value: done, turns: turn };
  }
  throw Object.assign(new Error('AI nu a încheiat lucrul în numărul de pași permis.'), { status: 502, expose: true });
}
