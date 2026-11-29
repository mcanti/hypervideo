import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readSettings, writeSettings, normalizeSettings } from './settings-store.js';

let dir, previous;
beforeEach(async () => { previous = process.env.STUDIO_DIR; dir = await fs.mkdtemp(path.join(os.tmpdir(), 'settings-')); process.env.STUDIO_DIR = dir; });
afterEach(async () => { if (previous === undefined) delete process.env.STUDIO_DIR; else process.env.STUDIO_DIR = previous; await fs.rm(dir, { recursive: true, force: true }); });

describe('settings', () => {
  it('defaults to the logo watermark and persists partial changes', async () => {
    expect((await readSettings()).watermark).toMatchObject({ enabled: true, type: 'image', position: 'bottom-right' });
    await writeSettings({ watermark: { type: 'text', text: 'ACME' } });
    await writeSettings({ defaults: { duration: 25 } });
    const saved = await readSettings();
    expect(saved.watermark).toMatchObject({ type: 'text', text: 'ACME', enabled: true });
    expect(saved.defaults.duration).toBe(25);
  });
  it('rejects values that could break the composition', () => {
    for (const watermark of [{ position: 'x' }, { image: 'data:text/html;base64,AAAA' }, { textColor: 'red;}' }, { opacity: 5 }, { fontFamily: 'x"' }]) {
      expect(() => normalizeSettings({ watermark })).toThrow();
    }
  });
});
