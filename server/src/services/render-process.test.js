import { describe, it, expect, vi } from 'vitest';
import { parseProgress, runWithProgress } from './render-process.js';
import { renderOptions, resolutionPreset } from './render-options.js';

const run = (code, options) => runWithProgress(process.execPath, ['-e', code], options);

describe('render progress', () => {
  it('reads the last progress line and ignores log lines', () => {
    expect(parseProgress('  \u001b[32m██\u001b[0m░░  25%  Starting frame capture\n  ███░  41%  Streaming frame 55/240 (5 workers)\n[INFO] cost 308ms\n')).toEqual({ percent: 41, step: 'Streaming frame 55/240 (5 workers)' });
    expect(parseProgress('[INFO] nothing here')).toBeNull();
  });
  it('reports progress while a command runs and fails with the end of its output', async () => {
    const onProgress = vi.fn();
    await run('console.log("  50%  Streaming frame 1/2")', { onProgress });
    expect(onProgress).toHaveBeenCalledWith({ percent: 50, step: 'Streaming frame 1/2' });
    await expect(run('console.error("Compositor crashed"); process.exit(1)')).rejects.toThrow('Compositor crashed');
  });
  it('stops a command that no longer advances, but not one that does', async () => {
    const frames = 'let n=0; const t=setInterval(()=>{console.log("  50%  Streaming frame "+(++n)+"/6"); if(n===6){clearInterval(t);}},60)';
    await run(frames, { stallMs: 400 });
    const stuck = 'setInterval(()=>console.log("  50%  Streaming frame 1/6"),50)';
    await expect(run(stuck, { stallMs: 300 })).rejects.toThrow(/nu a mai avansat/);
    await expect(run('setInterval(()=>{},1000)', { maxMs: 300 })).rejects.toThrow(/limita/);
  });
});

describe('render options', () => {
  const page = (width, height) => `<div data-composition-id="main" data-width="${width}" data-height="${height}"></div>`;
  it('fills in the defaults and keeps an older stored quality', () => {
    expect(renderOptions(undefined, undefined)).toEqual({ fps: 30, quality: 'draft', scale: 1 });
    expect(renderOptions({}, 'high')).toEqual({ fps: 30, quality: 'high', scale: 1 });
  });
  it('enlarges only to sizes the renderer offers', () => {
    expect(resolutionPreset(page(720, 1280), 2)).toBe('portrait-1440p');
    expect(resolutionPreset(page(1280, 720), 3)).toBe('landscape-4k');
    expect(resolutionPreset(page(1080, 1080), 2)).toBe('square-4k');
    expect(() => resolutionPreset(page(2560, 1440), 2)).toThrow(/nu este disponibilă/);
  });
});
