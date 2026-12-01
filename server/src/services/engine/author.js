/** The composition, written in one answer from an approved plan. */
import { compositionRequest } from '../composer.js';
import { interact, engineModels, userInput } from './gemini.js';
import { finalizeComposition, isCompleteComposition } from './finalize.js';
import { planAssets, planSection } from './planner.js';

export async function writeFromPlan({ plan, prompt, options, job, onProgress }) {
  const request = await compositionRequest(prompt, { ...options, projectAssets: planAssets(plan), three: { use3d: plan.use3d, skills: plan.skills } });
  const system = [request.system, request.threeRules].filter(Boolean).join('\n\n');
  const input = [userInput(`${request.user}\n\n${planSection(plan)}`)];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const started = Date.now();
    await onProgress?.(attempt === 1 ? `✍️ AI (${engineModels().author}) scrie compoziția după plan. Durează de obicei 1–2 min.` : '↩️ Răspuns incomplet; AI scrie din nou compoziția...');
    const answer = await interact({ model: engineModels().author, system, input, signal: job.signal, meter: job.meter, maxOutput: 65536, timeoutMs: 300_000, retries: 1 });
    const html = finalizeComposition(answer.text, { width: request.width, height: request.height, duration: request.duration, brandLogoRelPath: request.brandLogoRelPath });
    const complete = answer.status !== 'incomplete' && isCompleteComposition(html);
    job.trace.step('author', 'write_composition', { attempt }, complete ? `${html.length} characters` : 'incomplete answer', Date.now() - started);
    if (complete) return html;
  }
  throw Object.assign(new Error('AI a returnat o compoziție incompletă. Încearcă din nou.'), { status: 502 });
}
