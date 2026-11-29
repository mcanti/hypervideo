import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import VoiceSample, { sampleUrl } from './VoiceSample.jsx';
import { GEMINI_VOICES } from '../constants.js';

let sounds;
beforeEach(() => {
  sounds = [];
  vi.stubGlobal('Audio', class {
    constructor(url) { this.url = url; this.paused = false; sounds.push(this); }
    play() { return Promise.resolve(); }
    pause() { this.paused = true; }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('voice samples', () => {
  it('has a recording for every voice that can be chosen', () => {
    for (const { name } of GEMINI_VOICES) {
      const file = path.resolve(process.cwd(), `public${sampleUrl(name)}`);
      expect(existsSync(file) && statSync(file).size > 5000, name).toBe(true);
    }
  });

  it('plays the chosen voice, stops it, and plays only one at a time', () => {
    render(<><VoiceSample voice="Kore"><span /></VoiceSample><VoiceSample voice="Puck"><span /></VoiceSample></>);
    fireEvent.click(screen.getByRole('button', { name: 'Ascultă vocea Kore' }));
    expect(sounds[0].url).toBe('/voices/Kore.mp3');
    fireEvent.click(screen.getByRole('button', { name: 'Oprește mostra vocii Kore' }));
    expect(sounds[0].paused).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Ascultă vocea Kore' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ascultă vocea Puck' }));
    expect(sounds[1].paused).toBe(true);
    expect(screen.getByRole('button', { name: 'Ascultă vocea Kore' })).toBeInTheDocument();
    act(() => sounds[2].onended());
    expect(screen.getByRole('button', { name: 'Ascultă vocea Puck' })).toBeInTheDocument();
  });

  it('stops when another voice is chosen and reports a sample that cannot play', () => {
    const view = render(<VoiceSample voice="Kore"><span /></VoiceSample>);
    fireEvent.click(screen.getByRole('button', { name: 'Ascultă vocea Kore' }));
    view.rerender(<VoiceSample voice="Leda"><span /></VoiceSample>);
    expect(sounds[0].paused).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Ascultă vocea Leda' }));
    act(() => sounds[1].onerror());
    expect(screen.getByRole('alert')).toHaveTextContent('Leda nu poate fi redată');
  });
});
