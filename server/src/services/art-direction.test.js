import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DIRECTIONS, chooseDirection, findDirection } from './art-direction.js';
import { ART_STYLES } from '../../../client/src/constants.js';

const generate = vi.fn(async () => ({ response: { text: () => '<!DOCTYPE html><html><head></head><body><div id="root" data-composition-id="main" data-width="720" data-height="1280" data-duration="5"></div></body></html>' } }));
vi.mock('@google/generative-ai', () => ({ GoogleGenerativeAI: class { getGenerativeModel() { return { generateContent: generate }; } } }));
const { composeFromPrompt } = await import('./composer.js');
const sent = async options => {
  await composeFromPrompt('un video despre cursuri', { duration: 5, threeD: 'off', ...options });
  const [system, user] = generate.mock.calls.at(-1)[0];
  return { system: system.text, user: user.text };
};
beforeEach(() => generate.mockClear());

describe('art directions', () => {
  it('have the same names in the app and fonts of their own', () => {
    expect(DIRECTIONS.map(({ id, label }) => ({ id, label }))).toEqual(ART_STYLES);
    for (const direction of DIRECTIONS) expect(direction.brief, direction.id).toMatch(/"[A-Z][A-Za-z ]+"/);
  });
  it('picks one that was not used lately', () => {
    const recent = DIRECTIONS.slice(0, 5).map(item => item.id);
    for (let i = 0; i < 20; i++) {
      const chosen = chooseDirection({ recent, random: () => i / 20 });
      expect(recent).not.toContain(chosen.id);
    }
    // Older ones may come back.
    expect(chooseDirection({ recent: [...recent.slice(1), 'x', DIRECTIONS[0].id], random: () => 0 }).id).toBe(DIRECTIONS[0].id);
  });
  it('follows the person: a chosen direction, none, or their own look', () => {
    expect(chooseDirection({ style: 'swiss', ownLook: true }).id).toBe('swiss');
    expect(chooseDirection({ style: 'none' })).toBeNull();
    expect(chooseDirection({ style: 'nu-exista' })).toBeNull();
    expect(chooseDirection({ ownLook: true })).toBeNull();
    expect(findDirection(undefined)).toBeNull();
  });
});

describe('composition instructions', () => {
  it('no longer dictate one look', async () => {
    const { system, user } = await sent({ brandColors: [''], brandFonts: [] });
    expect(system).not.toMatch(/Dark background with accent|web-safe font names|80px minimum|ONLY entrance animations \(gsap\.from\)/);
    expect(system).toContain('NO exit animations');
    expect(system).toContain('never repeat: -1');
    expect(system).toContain('never with the facts');
    expect(system).toContain('line-height of at least 1.2');
    expect(user).not.toMatch(/Brand color palette|Use these fonts|Art direction/);
    expect(user.trim().split('\n').at(-1)).toContain('check every visible word');
  });
  it('add the direction, and the colours and fonts only when chosen', async () => {
    const { user } = await sent({ artDirection: 'brutalist', brandColors: ['#112233'], brandFonts: ['Georgia'] });
    expect(user).toContain(findDirection('brutalist').brief);
    expect(user).toContain('Brand color palette: ["#112233"]');
    expect(user).toContain('Use these fonts if available: ["Georgia"]');
  });
});
