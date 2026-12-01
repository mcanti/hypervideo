import { execSync, execFile } from 'child_process';
import path from 'path';
import fs from 'fs/promises';
import { existsSync } from 'fs';
import { randomUUID } from 'crypto';
import { normalizeCompositionDuration } from './composition-duration.js';
import { prepareComposition } from './composition-prepare.js';
import { runWithProgress } from './render-process.js';

const RENDERS_DIR = process.env.RENDERS_DIR || '/app/server/renders';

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

  /** The JSON report of a CLI command; it exits with an error when it finds one. */
  async _report(args, timeout) {
    const output = await new Promise((resolve, reject) => {
      execFile('npx', ['hyperframes', ...args], { timeout, maxBuffer: 10 * 1024 * 1024 },
        (err, stdout) => String(stdout || '').includes('{') ? resolve(String(stdout)) : reject(err || new Error('No report.')));
    });
    return JSON.parse(output.slice(output.indexOf('{')));
  }

  /** The errors of the static validator: `{ checked, findings: [{code, message}] }`. */
  async lintFindings() {
    try {
      const report = await this._report(['lint', this.workDir, '--json'], 60000);
      return { checked: true, findings: (report.findings || []).filter(finding => finding.severity === 'error')
        .map(finding => ({ code: String(finding.code), message: [finding.message, finding.fixHint, finding.snippet].filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 600) })) };
    } catch (e) {
      console.warn('[lint] the composition could not be checked:', e.message);
      return { checked: false, findings: [] };
    }
  }

  /**
   * Play the composition in a browser: `{ checked, findings }` with the messages
   * of its runtime errors. `checked` is false when it could not be played, as the
   * CLI skips the browser while the static validator still finds errors.
   * The CLI keeps its report in `.hyperframes/`, which project exports leave out.
   */
  async runtime() {
    try {
      const report = await this._report(['check', this.workDir, '--json', '--no-contrast', '--no-craft', '--no-cache', '--samples', '5'], 180000);
      const messages = (report.runtime?.findings || []).filter(finding => finding.severity === 'error')
        .map(finding => String(finding.message).replace(/\s+/g, ' ').slice(0, 600));
      return { checked: !report.browserSkipped, findings: [...new Set(messages)].slice(0, 6) };
    } catch (e) {
      console.warn('[check] the composition could not be checked:', e.message);
      return { checked: false, findings: [] };
    }
  }

  /** The runtime error messages alone, for callers that only correct what was found. */
  async check() {
    return (await this.runtime()).findings;
  }

  /**
   * Render the composition
   */
  async render({ quality = 'draft', fps = 30, resolution = null, variables = {}, onProgress } = {}) {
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
      ...(resolution ? ['--resolution', resolution] : []),
    ];

    const varsArg = Object.keys(variables).length > 0
      ? ['--variables', JSON.stringify(variables)]
      : [];
    args.push(...varsArg);

    try {
      await runWithProgress('npx', args, { onProgress });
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
