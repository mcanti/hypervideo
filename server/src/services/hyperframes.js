import { execSync, execFile } from 'child_process';
import path from 'path';
import fs from 'fs/promises';
import { existsSync } from 'fs';
import { randomUUID } from 'crypto';
import { normalizeCompositionDuration } from './composition-duration.js';
import { prepareComposition } from './composition-prepare.js';
import { findRoot, parseHtml } from './composition-html.js';
import { usesThree } from './three-skills.js';

const RENDERS_DIR = process.env.RENDERS_DIR || '/app/server/renders';

/** 3D is drawn on the CPU, so its time limit grows with the length and frame size. */
export function renderTimeout(html) {
  if (!usesThree(html)) return 300_000;
  const root = findRoot(parseHtml(html).elements);
  const seconds = Number(root?.attrs['data-duration']) || 120;
  const pixels = (Number(root?.attrs['data-width']) || 1280) * (Number(root?.attrs['data-height']) || 720);
  const scale = Math.max(1, pixels / (1280 * 720));
  return Math.min(3_600_000, Math.max(300_000, Math.ceil(seconds * scale * 30_000)));
}

export class HyperFramesEngine {
  /**
   * @param {string} workDir - Directory for the composition project
   */
  constructor(workDir) {
    this.workDir = workDir;
  }

  /**
   * Scaffold a new HyperFrames project
   */
  async init(template = 'blank') {
    await fs.mkdir(this.workDir, { recursive: true });
    try {
      await new Promise((resolve, reject) => {
        execFile('npx', ['hyperframes', 'init', this.workDir, '--example', template, '--non-interactive'], {
          stdio: 'pipe', timeout: 60000, maxBuffer: 1024 * 1024,
        }, (err) => err ? reject(err) : resolve());
      });
    } catch (e) {
      // Fallback: create minimal structure manually
      await this._createMinimalProject();
    }
  }

  /**
   * Write a composition HTML file
   */
  async writeComposition(html, { duration } = {}) {
    await fs.writeFile(path.join(this.workDir, 'index.html'), normalizeCompositionDuration(html, duration), 'utf-8');
  }

  /**
   * Run hyperframes lint
   */
  async lint() {
    try {
      await new Promise((resolve, reject) => {
        execFile('npx', ['hyperframes', 'lint', this.workDir], {
          stdio: 'pipe', timeout: 30000, maxBuffer: 1024 * 1024,
        }, (err, stdout, stderr) => {
          if (err) {
            // CLI writes diagnostics to stdout; stderr is usually empty
            err.capturedOutput = `${stdout || ''}${stderr || ''}`.trim();
            return reject(err);
          }
          resolve(stdout);
        });
      });
      return { ok: true, errors: null };
    } catch (e) {
      return {
        ok: false,
        errors: (e.capturedOutput || e.stderr?.toString() || e.message).slice(-1500),
      };
    }
  }

  /**
   * Play the composition in a browser; returns the messages of its runtime errors.
   * The CLI keeps its report in `.hyperframes/`, which project exports leave out.
   */
  async check() {
    try {
      // The command exits with an error when it finds one; the report is on stdout either way.
      const output = await new Promise((resolve, reject) => {
        execFile('npx', ['hyperframes', 'check', this.workDir, '--json', '--no-contrast', '--no-craft', '--no-cache', '--samples', '5'],
          { timeout: 180000, maxBuffer: 10 * 1024 * 1024 },
          (err, stdout) => String(stdout || '').includes('{') ? resolve(String(stdout)) : reject(err || new Error('No report.')));
      });
      const findings = JSON.parse(output.slice(output.indexOf('{'))).runtime?.findings || [];
      const messages = findings.filter(finding => finding.severity === 'error')
        .map(finding => String(finding.message).replace(/\s+/g, ' ').slice(0, 600));
      return [...new Set(messages)].slice(0, 6);
    } catch (e) {
      console.warn('[check] the composition could not be checked:', e.message);
      return [];
    }
  }

  /**
   * Render the composition
   */
  async render({ quality = 'draft', fps = 30, variables = {} } = {}) {
    // Normalize legacy projects too and apply the current watermark; both steps
    // are idempotent and keep the saved composition aligned with the output.
    const compositionPath = path.join(this.workDir, 'index.html');
    const original = await fs.readFile(compositionPath, 'utf8');
    const normalized = await prepareComposition(original);
    if (normalized !== original) await fs.writeFile(compositionPath, normalized, 'utf8');
    const projectName = path.basename(this.workDir);
    const outputDir = path.join(RENDERS_DIR, projectName);
    await fs.mkdir(outputDir, { recursive: true });
    const outputPath = path.join(outputDir, `${randomUUID()}.mp4`);

    const args = [
      'hyperframes', 'render', this.workDir,
      '--output', outputPath,
      '--quality', quality,
      '--fps', String(fps),
    ];

    const varsArg = Object.keys(variables).length > 0
      ? ['--variables', JSON.stringify(variables)]
      : [];
    args.push(...varsArg);

    try {
      await new Promise((resolve, reject) => {
        const proc = execFile('npx', args, {
          stdio: 'pipe',
          timeout: renderTimeout(normalized),
          maxBuffer: 10 * 1024 * 1024,
        }, (err, stdout, stderr) => {
          if (err) {
            // Keep the tail: the real failure is at the end of the CLI output
            const out = `${stdout || ''}\n${stderr || ''}`.trim();
            reject(new Error(out ? out.slice(-1500) : err.message));
          } else {
            resolve(stdout);
          }
        });
      });
      return { ok: true, outputPath };
    } catch (e) {
      return {
        ok: false,
        outputPath: null,
        error: e.message,
      };
    }
  }

  /**
   * Preview: return the composition HTML for iframe
   */
  async getPreview() {
    const htmlPath = path.join(this.workDir, 'index.html');
    try {
      return await fs.readFile(htmlPath, 'utf-8');
    } catch {
      return null;
    }
  }

  /**
   * Create minimal project structure if npx hyperframes init fails
   */
  async _createMinimalProject() {
    const minimalHtml = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><title>Video</title></head>
<body>
  <div id="root" data-composition-id="root" data-width="1920" data-height="1080" data-duration="5">
    <section id="scene-0" class="clip scene-content" data-start="0" data-duration="5" data-track-index="1">
      <h1 id="title">Your Video</h1>
    </section>
    <style>
      .scene-content {
        display: flex; flex-direction: column;
        justify-content: center; align-items: center;
        width: 100%; height: 100%;
        padding: 80px; box-sizing: border-box;
        background: #0d0d0d; color: #fff;
      }
      h1 { font-size: 64px; text-align: center; }
    </style>
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
    <script>
      window.__timelines = window.__timelines || {};
      const tl = gsap.timeline({ paused: true });
      tl.from("#title", { y: 40, opacity: 0, duration: 0.8, ease: "power3.out" }, 0.3);
      window.__timelines["root"] = tl;
    </script>
  </div>
</body>
</html>`;
    await this.writeComposition(minimalHtml);
  }

  /**
   * Clean up the project directory
   */
  async cleanup() {
    await fs.rm(this.workDir, { recursive: true, force: true });
  }
}

/**
 * Create a HyperFrames engine for a new project
 */
export async function createEngine(projectsDir) {
  const projectId = randomUUID();
  const workDir = path.join(projectsDir, projectId);
  const engine = new HyperFramesEngine(workDir);
  return { engine, projectId, workDir };
}
