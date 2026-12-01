import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { interact, createMeter } from './gemini.js';
import { runTools, schemaError } from './runner.js';
import { createTrace } from './trace.js';
import { useTools } from './job.js';
import { inventedClaims } from './planner.js';

const usage = { total_tokens: 100, total_input_tokens: 70, total_output_tokens: 20, total_thought_tokens: 10 };
let counter = 0;
const turn = (...calls) => ({ status: 'requires_action', usage, steps: [{ type: 'thought', signature: `sig-${++counter}` },
  ...calls.map(([name, args]) => ({ type: 'function_call', id: `call-${++counter}`, name, arguments: args }))] });
/** Answers Gemini requests from a script and keeps what was sent. */
function gemini(...script) {
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    requests.push(JSON.parse(init.body));
    const next = script.length > 1 ? script.shift() : script[0];
    if (next instanceof Error) throw next;
    return next.http ? { ok: false, status: next.http, json: async () => ({ error: { message: 'detalii' } }) } : { ok: true, status: 200, json: async () => next };
  }));
  return requests;
}
beforeAll(() => { process.env.GEMINI_API_KEY = 'test'; });
afterEach(() => vi.unstubAllGlobals());
const quick = { model: 'm', input: [], delay: () => 1 };

describe('calling Gemini', () => {
  it('sends the request statelessly and counts what it consumed', async () => {
    const meter = createMeter();
    const requests = gemini({ status: 'completed', usage, steps: [{ type: 'model_output', content: [{ type: 'text', text: 'da' }] }] });
    const answer = await interact({ ...quick, system: 'rules', thinking: 'low', meter });
    expect(answer).toMatchObject({ status: 'completed', text: 'da', calls: [] });
    expect(requests[0]).toMatchObject({ model: 'm', store: false, system_instruction: 'rules', generation_config: { thinking_level: 'low' } });
    expect(meter.summary()).toEqual({ calls: 1, input: 70, output: 20, thoughts: 10, total: 100, models: { m: 100 } });
  });
  it('retries overload and broken connections, but not refused requests', async () => {
    const requests = gemini({ http: 503 }, new Error('reset'), { status: 'completed', steps: [] });
    await expect(interact(quick)).resolves.toMatchObject({ status: 'completed' });
    expect(requests).toHaveLength(3);
    gemini({ http: 429 });
    await expect(interact(quick)).rejects.toMatchObject({ status: 429 });
    const refused = gemini({ http: 400 });
    await expect(interact(quick)).rejects.toThrow('(400): detalii');
    expect(refused).toHaveLength(1);
    gemini({ status: 'failed', steps: [] });
    await expect(interact(quick)).rejects.toThrow('nu a putut finaliza');
  });
  it('stops at the deadline of the job', async () => {
    const requests = gemini({ status: 'completed', steps: [] });
    await expect(interact({ ...quick, signal: AbortSignal.abort() })).rejects.toMatchObject({ status: 504 });
    expect(requests).toHaveLength(0);
    gemini({ http: 503 });
    await expect(interact({ ...quick, delay: () => 5000, signal: AbortSignal.timeout(30) })).rejects.toMatchObject({ status: 504 });
  });
});

const tools = (log = []) => ({
  look: { description: 'l', parameters: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', items: { type: 'string' } } } },
    run: async ({ ids }) => { log.push(ids.join()); return { text: `saw ${ids.join()}`, image: Buffer.from('jpg') }; } },
  broken: { description: 'b', parameters: { type: 'object', properties: {} }, run: async () => { throw new Error('Pexels is down'); } },
  finish: { description: 'f', parameters: { type: 'object', required: ['summary'], properties: { summary: { type: 'string' } } }, run: async ({ summary }) => ({ text: 'ok', done: summary }) },
});

describe('the tool loop', () => {
  it('returns the model\'s steps unchanged and answers parallel calls by id', async () => {
    const first = turn(['look', { ids: ['m1'] }], ['look', { ids: ['m2'] }]);
    const requests = gemini(first, turn(['finish', { summary: 'gata' }]));
    const log = [], trace = createTrace();
    await expect(runTools({ phase: 'p', model: 'm', input: 'cerere', tools: tools(log), finish: 'finish', trace })).resolves.toEqual({ value: 'gata', turns: 2 });
    expect(log).toEqual(['m1', 'm2']);
    expect(requests[0].generation_config.tool_choice).toBe('any');
    expect(requests[1].input.slice(1, 4)).toEqual(first.steps);
    const results = requests[1].input.filter(step => step.type === 'function_result');
    expect(results.map(step => step.call_id)).toEqual(first.steps.slice(1).map(step => step.id));
    expect(results[0].result).toEqual([{ type: 'text', text: 'saw m1' }, { type: 'image', mime_type: 'image/jpeg', data: Buffer.from('jpg').toString('base64') }]);
    expect(trace.steps.map(step => step.tool)).toEqual(['look', 'look', 'finish']);
  });
  it('tells the model about unknown tools, bad arguments and failures', async () => {
    const requests = gemini(turn(['delete_all', {}], ['look', { ids: 'm1' }], ['look', {}], ['broken', {}], ['toString', {}]), turn(['finish', { summary: 'x' }]));
    await runTools({ phase: 'p', model: 'm', input: 'c', tools: tools(), finish: 'finish' });
    const results = requests[1].input.filter(step => step.type === 'function_result');
    expect(results.every(step => step.is_error)).toBe(true);
    expect(results.map(step => step.result[0].text)).toEqual([
      'ERROR: There is no tool named delete_all.', 'ERROR: Invalid arguments: arguments.ids must be of type array.',
      'ERROR: Invalid arguments: arguments.ids is required.', 'ERROR: Pexels is down', 'ERROR: There is no tool named toString.']);
  });
  it('leaves only the final tool on the last turn or near the token limit, and gives up after it', async () => {
    const requests = gemini(turn(['look', { ids: ['m1'] }]));
    await expect(runTools({ phase: 'p', model: 'm', input: 'c', tools: tools(), finish: 'finish', maxTurns: 3 })).rejects.toThrow('numărul de pași');
    expect(requests).toHaveLength(3);
    expect(requests[2].generation_config.tool_choice).toEqual({ allowed_tools: { mode: 'any', tools: ['finish'] } });
    const near = gemini(turn(['finish', { summary: 'x' }]));
    const meter = createMeter({ limit: 1000 });
    meter.add('m', { total_tokens: 900 });
    await runTools({ phase: 'p', model: 'm', input: 'c', tools: tools(), finish: 'finish', meter });
    expect(near[0].generation_config.tool_choice.allowed_tools.tools).toEqual(['finish']);
  });
  it('reminds a model that answered in words, and ignores calls after the end', async () => {
    const log = [];
    const requests = gemini({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'gata' }] }] }, turn(['finish', { summary: 'x' }], ['look', { ids: ['m9'] }]));
    await runTools({ phase: 'p', model: 'm', input: 'c', tools: tools(log), finish: 'finish' });
    expect(requests[1].input.at(-1).content[0].text).toContain('call finish');
    expect(log).toEqual([]);
  });
  it('checks small schemas', () => {
    expect(schemaError({ type: 'integer' }, 2)).toBeNull();
    expect(schemaError({ type: 'number' }, 2)).toBeNull();
    expect(schemaError({ type: 'string', enum: ['a'] }, 'b')).toContain('one of');
    expect(schemaError({ type: 'array', items: { type: 'integer' } }, [1, 'x'])).toContain('[1]');
  });
});

it('finds figures and promises that the request never gave', () => {
  const request = 'Reducere de 20% până pe 15 mai, în 3 pași. Peste 1.500 clienți.';
  expect(inventedClaims('Reducere 20 %, pasul 1 din 3, 15 mai', request)).toEqual([]);
  expect(inventedClaims('Deschis 24/7 · Ediția 2025 · 5% extra · 9 lei', request)).toEqual(['24', '2025', '5%', '9 lei']);
  expect(inventedClaims('Progres garantat, testare GRATUITĂ, free trial, acces nelimitat', request)).toEqual(['garantat', 'GRATUITĂ', 'free', 'nelimitat']);
  expect(inventedClaims('Consultație gratuită · freelance', 'Prima consultație e gratuit.')).toEqual([]);
});

it('chooses the engine per kind of job', () => {
  expect(useTools('ADJUST')).toBe(false);
  vi.stubEnv('ENGINE', 'agent'); expect(useTools('ADJUST')).toBe(true);
  vi.stubEnv('ENGINE_ADJUST', 'classic'); expect(useTools('ADJUST')).toBe(false);
  vi.unstubAllEnvs();
});
