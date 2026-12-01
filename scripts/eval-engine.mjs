#!/usr/bin/env node
/**
 * Runs real generation scenarios against a running server and reports what
 * failed, how long it took and what it cost. It creates versions and projects,
 * so point it at a copy of the data, never at the one you work in.
 *
 *   node scripts/eval-engine.mjs --base http://127.0.0.1:3927/api --runs 3 --out result.json [--only collage,3d]
 */
import fs from 'node:fs/promises';

const args = Object.fromEntries(process.argv.slice(2).reduce((list, value, i, all) => value.startsWith('--') ? [...list, [value.slice(2), all[i + 1]]] : list, []));
const BASE = args.base || 'http://127.0.0.1:3927/api';
const RUNS = Number(args.runs) || 1;
const TIMEOUT = 15 * 60_000;
if (/:3017\b|:5173\b/.test(BASE) && !args.force) throw new Error('This looks like the working stack. Use a copy (or pass --force 1).');

async function call(path, body, method) {
  const response = await fetch(BASE + path, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path}: ${response.status} ${data.error || ''}`);
  return data;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function wait(videoId) {
  const start = Date.now();
  for (;;) {
    const status = await call(`/video/${videoId}/status`);
    if (status.status !== 'generating') return { status, seconds: Math.round((Date.now() - start) / 1000) };
    if (Date.now() - start > TIMEOUT) return { status: { ...status, status: 'timeout' }, seconds: Math.round((Date.now() - start) / 1000) };
    await sleep(3000);
  }
}

/** What the finished composition really contains. */
async function inspect(projectId, videoId) {
  const version = (await call(`/projects/${projectId}/versions`)).find(item => item.videoId === videoId);
  const response = await fetch(`${BASE}/video/${videoId}/composition`);
  const html = response.ok ? await response.text() : '';
  const visible = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  const referenced = [...new Set([...html.matchAll(/(?:media|assets)\/[\w.%-]+\.[a-z0-9]{2,5}/gi)].map(match => match[0]))];
  const missing = [];
  for (const file of referenced) if (!(await fetch(`${BASE}/video/${videoId}/${file}`, { method: 'HEAD' })).ok) missing.push(file);
  const shown = (version?.assets || []).filter(asset => visible.includes(`media/${asset.id}`) || new RegExp(`url\\([^)]*media/${asset.id}`).test(html));
  const scenes = [...visible.matchAll(/<section\b[^>]*class="[^"]*clip[^"]*"[^>]*>([\s\S]*?)<\/section>/gi)].map(match => match[1].replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim());
  return { version, html, missing, shown, scenes };
}

const library = async name => {
  const project = (await call('/projects')).find(item => item.name === name);
  if (!project) throw new Error(`Project "${name}" is not in this copy of the data.`);
  return call(`/projects/${project.id}`);
};
const newProject = async name => (await call('/projects', { name: `eval ${name} ${Date.now()}` })).id;
const generate = async (projectId, prompt, options = {}) => (await call('/video/generate', { prompt, options: { projectId, duration: 12, width: 720, height: 1280, useAudio: false, threeD: 'off', ...options } })).videoId;
const secretary = assets => assets.filter(asset => asset.name.toLowerCase().startsWith('secretary phone'));

// Each scenario starts a job and says what its result must satisfy.
const SCENARIOS = {
  async collage() {
    const project = await library('lumi.bot');
    const prompt = 'Reclamă de 12 secunde pentru lumi.bot, secretara bazată pe AI. Scena 1: titlu. Scena 2: colaj rapid cu exact 15 imagini din materialele care încep cu "secretary phone". Scena 3: logo și îndemn la acțiune.';
    return { projectId: project.id, videoId: await generate(project.id, prompt), expect: ({ shown }) => ({ 'exactly 15 secretary images': secretary(shown).length === 15 }) };
  },
  async pexels() {
    const id = await newProject('pexels');
    const prompt = 'Reclamă pentru cursuri de limba română online. Caută imagini potrivite pe Pexels: 4 fotografii cu oameni care învață pe telefon și un video cu un oraș din România. Fă un colaj cu fotografiile.';
    return { projectId: id, videoId: await generate(id, prompt), expect: ({ shown }) => ({ '4 photos on screen': shown.filter(asset => asset.kind === 'image').length >= 4, '1 video on screen': shown.some(asset => asset.kind === 'video') }) };
  },
  async adjust() {
    const project = await library('lumi.bot');
    const parent = project.versions.find(version => version.number === 3);
    const instruction = 'modifica scena 2. Foloseste materialele care incep cu "secretary phone" in loc de imaginile care sunt acum folosite in scena';
    const { videoId } = await call(`/video/${parent.videoId}/adjust`, { projectId: project.id, parentVersionId: parent.id, instruction });
    return { projectId: project.id, videoId, expect: ({ shown }) => ({ 'secretary images on screen': secretary(shown).length >= 12 }) };
  },
  async remove() {
    const project = await library('lumi.bot');
    const first = await SCENARIOS.collage();
    await wait(first.videoId);
    const parent = (await call(`/projects/${project.id}/versions`)).find(version => version.videoId === first.videoId);
    const { videoId } = await call(`/video/${parent.videoId}/adjust`, { projectId: project.id, parentVersionId: parent.id, instruction: 'scoate din scena 2 toate imaginile care incep cu "secretary phone" si pune in locul lor un fundal colorat cu un singur titlu' });
    return { projectId: project.id, videoId, expect: ({ shown }) => ({ 'no secretary images left': secretary(shown).length === 0 }) };
  },
  async notext() {
    const id = await newProject('notext');
    const prompt = 'Reclamă de 9 secunde pentru o cafenea, în 3 scene egale. Scena 1: titlul "Cafea proaspătă". Scena 2: fără niciun text, doar forme animate care sugerează aburul. Scena 3: "Te așteptăm".';
    return { projectId: id, videoId: await generate(id, prompt, { duration: 9 }), expect: ({ scenes }) => ({ 'scene 2 has no text': scenes.length >= 3 && scenes[1] === '' }) };
  },
  async plain() {
    const id = await newProject('plain');
    return { projectId: id, videoId: await generate(id, 'Reclamă pentru cursuri-romana.ro: cursuri online de limba română pentru străinii care lucrează în România. Îndemn: Înscrie-te pe cursuri-romana.ro.'), expect: ({ scenes }) => ({ 'has the call to action': scenes.join(' ').toLowerCase().includes('cursuri-romana.ro') }) };
  },
  async '3d'() {
    const id = await newProject('3d');
    return { projectId: id, videoId: await generate(id, 'Un glob 3D care se rotește, cu particule aurii și titlul "Lumea ta".', { duration: 8, threeD: 'auto' }), expect: ({ html }) => ({ 'uses Three.js': /three/i.test(html) }) };
  },
  async surprise() {
    const project = await library('lumi.bot');
    const parent = project.versions.find(version => version.number === 3);
    const { videoId } = await call(`/video/${parent.videoId}/surprise`, { projectId: project.id, parentVersionId: parent.id });
    return { projectId: project.id, videoId, expect: ({ scenes, version }) => ({ 'has scenes': scenes.length > 0, 'has a new brief': !!version && version.prompt !== parent.prompt }) };
  },
  async website() {
    const id = await newProject('website');
    return { projectId: id, videoId: await generate(id, 'Prezintă produsul de pe site în 3 scene, cu logo-ul și capturi de pe site.', { useWebsite: true, sourceUrl: 'https://lumi.bot' }), expect: ({ shown, html }) => ({ 'site materials or logo on screen': shown.length > 0 || html.includes('assets/logo-site') }) };
  },
};

const names = args.only ? args.only.split(',') : Object.keys(SCENARIOS);
const results = [];
for (let run = 1; run <= RUNS; run++) {
  for (const name of names) {
    const result = { scenario: name, run };
    try {
      const job = await SCENARIOS[name]();
      const { status, seconds } = await wait(job.videoId);
      Object.assign(result, { status: status.status, seconds, error: status.error || undefined });
      if (status.status === 'composition_ready') {
        const seen = await inspect(job.projectId, job.videoId);
        result.checks = { ...job.expect(seen), 'no missing files': seen.missing.length === 0, 'lint ok': status.debugInfo?.lint?.ok !== false };
        result.missing = seen.missing.slice(0, 5);
        result.warnings = status.warnings.map(warning => `${warning.type}: ${warning.message.slice(0, 200)}`);
        result.tokens = status.debugInfo?.ai?.tokens;
        result.engine = status.debugInfo?.ai ? 'agent' : 'classic';
      }
      result.passed = result.status === 'composition_ready' && Object.values(result.checks).every(Boolean);
      result.videoId = job.videoId;
    } catch (err) { Object.assign(result, { passed: false, error: err.message }); }
    results.push(result);
    console.log(JSON.stringify(result));
    if (args.out) await fs.writeFile(args.out, JSON.stringify(results, null, 1));
  }
}
const seconds = results.map(item => item.seconds).filter(Boolean).sort((a, b) => a - b);
console.log(`\npassed ${results.filter(item => item.passed).length}/${results.length} · median ${seconds[Math.floor(seconds.length / 2)] || '-'} s · longest ${seconds.at(-1) || '-'} s`);
