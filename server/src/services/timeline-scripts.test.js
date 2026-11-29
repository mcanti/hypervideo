import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { retimeScript, healRetiming, ensureAnimationScripts } from './timeline-scripts.js';

const body = script => script.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
const changes = { b: { end: 9, startShift: -2, endShift: -2 } };

/** A page where listeners run only when told to, as in the browser and in the renderer. */
function page(readyState) {
  const listeners = [], timers = [];
  const section = { id: 'b', closest: () => section };
  const tween = { at: 6, vars: {}, targets: () => [section], startTime(value) { if (value === undefined) return this.at; this.at = value; return this; } };
  const document = { readyState, querySelector: () => ({ getAttribute: () => 'main' }), addEventListener: (type, listener) => listeners.push(listener) };
  const window = { addEventListener: (type, listener) => listeners.push(listener) };
  const context = vm.createContext({ window, document, setTimeout: listener => timers.push(listener) });
  // The composition builds its timeline on DOMContentLoaded, registered before our script runs.
  const build = () => { window.__timelines = { main: { getChildren: () => [tween] } }; };
  return { context, tween, listeners, timers, build };
}
const run = (host, code) => vm.runInContext(code, host.context);

describe('retiming script', () => {
  it.each(['loading', 'interactive', 'complete'])('waits for a timeline built later when the page is %s', state => {
    const host = page(state);
    host.listeners.push(host.build);
    run(host, body(retimeScript(changes)));
    expect(host.tween.at).toBe(6);
    for (const listener of [...host.listeners, ...host.listeners]) listener();
    for (const timer of host.timers) timer();
    expect(host.tween.at).toBe(4);
  });
  it('moves the tweens at once when the timeline already exists, and leaves added animations alone', () => {
    const host = page('loading'); host.build();
    run(host, body(retimeScript(changes)));
    expect(host.tween.at).toBe(4);
    expect(host.listeners).toHaveLength(0);
    const own = page('loading'); own.build(); own.tween.vars.data = 'www2video-anim';
    run(own, body(retimeScript(changes)));
    expect(own.tween.at).toBe(6);
  });
  it('updates scripts saved in an earlier form and stays stable', () => {
    const current = retimeScript(changes);
    const earlier = current.replace("run();if(!done){", "if(document.readyState==='loading'){");
    expect(healRetiming(`<body>${earlier}</body>`)).toBe(`<body>${current}</body>`);
    expect(healRetiming(current)).toBe(current);
  });
});

describe('animation scripts', () => {
  it('leaves animated elements out of the original tweens and adds the chosen one through the timeline', () => {
    const element = (anim, attrs = {}) => ({ getAttribute: name => name === 'data-anim' ? anim : attrs[name] ?? null, closest: () => scene });
    const scene = { id: 'a', getAttribute: name => ({ 'data-start': '4', 'data-duration': '5' })[name] };
    const own = element('from-left', { 'data-anim-at': '1', 'data-anim-duration': '0.5' }), other = element(null);
    const calls = [];
    function Timeline() {}
    Timeline.prototype.from = function (targets, vars, at) { calls.push({ targets, vars, at }); return this; };
    const listeners = [];
    const gsap = { core: { Timeline }, utils: { toArray: value => [value].flat() }, from() {} };
    const document = { readyState: 'interactive', createElement: () => ({ spare: true }), querySelector: () => ({ getAttribute: () => 'main' }), querySelectorAll: () => [own], getElementById: () => null, addEventListener: (type, listener) => listeners.push(listener) };
    const window = { gsap, addEventListener: (type, listener) => listeners.push(listener) };
    const context = vm.createContext({ window, document, gsap, Array, setTimeout: () => {} });
    const html = ensureAnimationScripts('<html><head><script src="gsap.min.js"></script></head><body><div data-composition-id="main"><p data-anim="from-left">a</p></div></body></html>');
    const [patch, apply] = [...html.matchAll(/<script data-www2video[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]);
    vm.runInContext(patch, context);
    vm.runInContext(apply, context);
    // The renderer hands out a stand-in for the timeline: only its own methods may be used.
    const real = new Timeline(), proxy = { from: (...args) => real.from(...args), getChildren: () => [] };
    proxy.from([own, other], { opacity: 0 }, 0);
    proxy.from(own, { opacity: 0 }, 0.2);
    window.__timelines = { main: proxy };
    for (const listener of listeners) listener();
    expect(calls[0].targets).toEqual([other]);
    expect(calls[1].targets).toEqual([{ spare: true }]);
    expect(calls.slice(2)).toHaveLength(1);
    expect(calls[2]).toMatchObject({ targets: own, at: 5, vars: { x: -140, opacity: 0, duration: 0.5, data: 'www2video-anim' } });
  });
  it('are valid JavaScript', () => {
    const html = ensureAnimationScripts('<html><head><script src="gsap.min.js"></script></head><body><div data-composition-id="main"><p data-anim="fade">a</p></div></body></html>');
    const scripts = [...html.matchAll(/<script data-www2video[^>]*>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(2);
    for (const [, code] of scripts) expect(() => new vm.Script(code)).not.toThrow();
  });
});
