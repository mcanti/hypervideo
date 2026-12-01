import { GoogleGenerativeAI } from '@google/generative-ai';
import { threeEditGuide } from './three-skills.js';

/** Revise an existing HyperFrames composition, preserving all unspecified behavior. */
export async function adjustComposition({ html, instruction, prompt, assets = [], threeMode = 'auto' }) {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not configured');
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({model:'gemini-3.5-flash'}, { timeout: 240_000 });
  const threeRules = await threeEditGuide({ html, instruction, mode: threeMode });
  const result = await model.generateContent([
    {text:'You edit existing HyperFrames HTML video compositions. Apply the requested adjustment to the provided HTML. Preserve all unspecified scenes, duration, timing, media, audio, subtitles and the HyperFrames timeline contract. Use only existing local media paths below when referring to assets, exactly as written; never invent file names or paths. If the adjustment asks for material that is not listed, leave the existing media unchanged. Return the entire complete HTML document only, with no markdown or explanation.'},
    ...(threeRules ? [{text:threeRules}] : []),
    {text:`Original brief:\n${prompt}\n\nAdjustment:\n${instruction}\n\nAvailable assets:\n${assets.map(a => `${a.name} (${a.kind}): ${a.path}`).join('\n')}\n\nExisting HTML:\n${html}`},
  ]);
  const revised = result.response.text().replace(/^```(?:html)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  if (!/<(?:!doctype\s+html|html\b)/i.test(revised) || !/<\/html\s*>/i.test(revised) || !/data-composition-id\s*=/.test(revised) || !/window\.__timelines/.test(revised)) throw new Error('Adjusted composition is invalid; the original remains unchanged.');
  return revised;
}
