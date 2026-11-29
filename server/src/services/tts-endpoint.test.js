import { describe, it, expect, vi, afterEach } from 'vitest';
import os from 'node:os';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

describe('generateTTS without a service account file', () => {
  it('uses the Gemini API key and returns WAV at the reported rate', async () => {
    // A directory is what Docker creates when a bind-mounted key file is missing.
    vi.stubEnv('TTS_SERVICE_ACCOUNT_PATH', os.tmpdir());
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/l16; rate=16000', data: Buffer.alloc(32).toString('base64') } }] } }] }) }));
    vi.stubGlobal('fetch', fetcher);
    const { generateTTS } = await import('./tts.js');
    const wav = await generateTTS('Salut', 'Puck');
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(fetcher.mock.calls[0][0]).toContain('generativelanguage.googleapis.com');
    expect(fetcher.mock.calls[0][1].headers['x-goog-api-key']).toBe('test-key');
  });
  it('explains how to configure it when nothing is available', async () => {
    vi.stubEnv('TTS_SERVICE_ACCOUNT_PATH', '/nonexistent/key.json');
    vi.stubEnv('GEMINI_API_KEY', '');
    const { generateTTS } = await import('./tts.js');
    await expect(generateTTS('Salut')).rejects.toThrow(/GEMINI_API_KEY/);
  });
});
