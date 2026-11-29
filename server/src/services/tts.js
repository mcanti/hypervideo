import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

const KEY_PATH = process.env.TTS_SERVICE_ACCOUNT_PATH || process.env.TTS_SERVICE_ACCOUNT || '/app/keys/service-account.json';
const PROJECT_ID = process.env.GCLOUD_PROJECT || 'gen-lang-client-0575393893';
const LOCATION = 'us-central1';
const TTS_MODEL = 'gemini-3.1-flash-tts-preview';
const VERTEX_API = `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${PROJECT_ID}/locations/${LOCATION}/publishers/google/models/${TTS_MODEL}:generateContent`;
const GEMINI_API = `https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODEL}:generateContent`;

/**
 * Convert PCM Int16 buffer to WAV format
 */
function pcmToWav(pcmBuffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
  const dataLength = pcmBuffer.length;
  const headerLength = 44;
  const buffer = Buffer.alloc(headerLength + dataLength);

  // RIFF header
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataLength, 4);
  buffer.write('WAVE', 8);

  // fmt chunk
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * bitsPerSample / 8, 28);
  buffer.writeUInt16LE(numChannels * bitsPerSample / 8, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);

  // data chunk
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataLength, 40);
  pcmBuffer.copy(buffer, 44);

  return buffer;
}

/**
 * Vertex AI is used when a service account key file is present; otherwise the
 * Gemini API with GEMINI_API_KEY (the same key that generates compositions).
 * A missing Docker bind-mount source shows up as a directory, hence isFile().
 */
async function resolveEndpoint() {
  const hasKeyFile = await fs.stat(KEY_PATH).then(info => info.isFile(), () => false);
  if (hasKeyFile) return { name: 'Vertex AI', url: VERTEX_API, headers: { Authorization: `Bearer ${await getAccessToken()}` } };
  if (process.env.GEMINI_API_KEY) return { name: 'Gemini API', url: GEMINI_API, headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY } };
  throw new Error('TTS is not configured: set GEMINI_API_KEY or provide a service account key file.');
}

/**
 * Generate TTS audio using Gemini TTS.
 * Returns a WAV audio buffer (converted from PCM, 24kHz by default).
 */
export async function generateTTS(text, voice = 'Kore') {
  const endpoint = await resolveEndpoint();

  const body = {
    contents: [{
      role: 'user',
      parts: [{ text: text }]
    }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: voice }
        }
      }
    }
  };

  const response = await fetch(endpoint.url, {
    method: 'POST',
    headers: { ...endpoint.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`${endpoint.name} TTS error ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const inline = data.candidates?.[0]?.content?.parts?.[0]?.inlineData;

  if (!inline?.data) {
    throw new Error(`${endpoint.name} TTS returned no audio data`);
  }

  const audio = Buffer.from(inline.data, 'base64');
  if (audio.toString('ascii', 0, 4) === 'RIFF') return audio;
  return pcmToWav(audio, Number(inline.mimeType?.match(/rate=(\d+)/)?.[1]) || 24000);
}

/**
 * Generate an OAuth2 access token from service account JWT
 */
let cachedToken = null;
let tokenExpiry = 0;

async function getAccessToken() {
  // Return cached token if still valid (with 5 min buffer)
  if (cachedToken && Date.now() < tokenExpiry - 300000) {
    return cachedToken;
  }

  const keyData = JSON.parse(await fs.readFile(KEY_PATH, 'utf-8'));
  const { client_email, private_key, token_uri } = keyData;

  // Create JWT assertion
  const issued = Math.floor(Date.now() / 1000);
  const expires = issued + 3600; // 1 hour

  const jwtHeader = { alg: 'RS256', typ: 'JWT', kid: keyData.private_key_id };
  const jwtClaim = {
    iss: client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: token_uri,
    exp: expires,
    iat: issued,
  };

  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const signatureInput = `${encode(jwtHeader)}.${encode(jwtClaim)}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signatureInput);
  const signature = signer.sign(private_key, 'base64url');
  const assertion = `${signatureInput}.${signature}`;

  // Exchange JWT for access token
  const response = await fetch(token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Token exchange failed: ${response.status} ${errText.slice(0, 200)}`);
  }

  const data = await response.json();
  cachedToken = data.access_token;
  tokenExpiry = Date.now() + (data.expires_in || 3600) * 1000;

  return cachedToken;
}
