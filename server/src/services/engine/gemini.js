/**
 * The calls to Gemini's Interactions API. Nothing is stored on Google's side
 * (`store: false`): each request carries the whole exchange, and the steps the
 * model returned are sent back exactly as they came.
 */
const API = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const RETRY = new Set([429, 500, 502, 503, 504]);
const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });

/** Tool turns use the quick model; the composition is written by the stronger one. */
export const engineModels = () => ({
  planner: process.env.GEMINI_MODEL_PLANNER || 'gemini-3.5-flash',
  author: process.env.GEMINI_MODEL_AUTHOR || 'gemini-3.8-flash',
});

export const TOKEN_LIMIT = 1_000_000;

/** Counts what a job consumed; near the limit the model has to wrap up. */
export function createMeter({ limit = Number(process.env.ENGINE_TOKEN_LIMIT) || TOKEN_LIMIT } = {}) {
  const total = { calls: 0, input: 0, output: 0, thoughts: 0, total: 0 }, models = {};
  return {
    add(model, usage = {}) {
      total.calls++; models[model] = (models[model] || 0) + (usage.total_tokens || 0);
      total.input += usage.total_input_tokens || 0; total.output += usage.total_output_tokens || 0;
      total.thoughts += usage.total_thought_tokens || 0; total.total += usage.total_tokens || 0;
    },
    near: () => total.total >= limit * 0.8,
    summary: () => ({ ...total, models: { ...models } }),
  };
}

export const retryDelay = attempt => 2000 * (attempt + 1) ** 2;
const pause = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(done, ms);
  function done() { signal?.removeEventListener('abort', stop); resolve(); }
  function stop() { clearTimeout(timer); reject(signal.reason); }
  signal?.addEventListener('abort', stop, { once: true });
});
const expired = () => problem(504, 'Generarea a depășit timpul permis.');

export const userInput = content => ({ type: 'user_input', content: typeof content === 'string' ? [{ type: 'text', text: content }] : content });

/**
 * One request. `input` is the list of steps so far; `signal` is the job's
 * deadline. Returns `{ status, steps, calls, text }`.
 */
export async function interact({ model, system, input, tools, toolChoice, thinking, maxOutput, signal, timeoutMs = 120_000, meter, retries = 2, delay = retryDelay }) {
  if (!process.env.GEMINI_API_KEY) throw problem(503, 'GEMINI_API_KEY nu este configurată.');
  const config = { ...(toolChoice ? { tool_choice: toolChoice } : {}), ...(thinking ? { thinking_level: thinking } : {}), ...(maxOutput ? { max_output_tokens: maxOutput } : {}) };
  const body = JSON.stringify({ model, store: false, input, ...(system ? { system_instruction: system } : {}), ...(tools?.length ? { tools } : {}), ...(Object.keys(config).length ? { generation_config: config } : {}) });
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw expired();
    const limit = AbortSignal.timeout(timeoutMs);
    let response, data;
    try {
      response = await fetch(API, { method: 'POST', headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' }, body, signal: signal ? AbortSignal.any([signal, limit]) : limit });
      data = await response.json().catch(() => null);
    } catch (err) {
      if (signal?.aborted) throw expired();
      if (attempt >= retries) throw problem(502, `Gemini nu răspunde (${err.name === 'TimeoutError' ? 'timp depășit' : err.message}).`);
      await pause(delay(attempt), signal).catch(() => { throw expired(); });
      continue;
    }
    if (RETRY.has(response.status) && attempt < retries) { await pause(delay(attempt), signal).catch(() => { throw expired(); }); continue; }
    if (response.status === 429) throw problem(429, 'Limita Gemini a fost atinsă. Încearcă mai târziu.');
    if (!response.ok || !data) throw problem(502, `Gemini a refuzat cererea (${response.status}): ${String(data?.error?.message || '').slice(0, 300)}`);
    meter?.add(model, data.usage);
    if (data.status === 'failed' || data.status === 'cancelled') throw problem(502, 'Gemini nu a putut finaliza răspunsul.');
    const steps = Array.isArray(data.steps) ? data.steps : [];
    return {
      status: data.status, steps,
      calls: steps.filter(step => step.type === 'function_call'),
      text: steps.filter(step => step.type === 'model_output').flatMap(step => step.content || []).map(part => part.text || '').join(''),
    };
  }
}
