import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

export const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
const blocked4 = new net.BlockList();
const blocked6 = new net.BlockList();
for (const [address, prefix, type] of [
  ['0.0.0.0',8,'ipv4'], ['10.0.0.0',8,'ipv4'], ['100.64.0.0',10,'ipv4'], ['127.0.0.0',8,'ipv4'],
  ['169.254.0.0',16,'ipv4'], ['172.16.0.0',12,'ipv4'], ['192.0.0.0',24,'ipv4'], ['192.168.0.0',16,'ipv4'],
  ['198.18.0.0',15,'ipv4'], ['224.0.0.0',4,'ipv4'], ['240.0.0.0',4,'ipv4'],
  ['::',128,'ipv6'], ['::1',128,'ipv6'], ['::ffff:0:0',96,'ipv6'], ['fc00::',7,'ipv6'], ['fe80::',10,'ipv6'], ['ff00::',8,'ipv6'],
]) (type === 'ipv4' ? blocked4 : blocked6).addSubnet(address, prefix, type);
export function isPublicAddress(address) {
  const type = net.isIP(address);
  return !!type && !(type === 4 ? blocked4 : blocked6).check(address, type === 4 ? 'ipv4' : 'ipv6');
}
export function detectMedia(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  const ascii = (a, b) => buffer.toString('ascii', a, b);
  if (buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return { mime: 'image/png', kind: 'image' };
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { mime: 'image/jpeg', kind: 'image' };
  if (['GIF87a','GIF89a'].includes(ascii(0,6))) return { mime: 'image/gif', kind: 'image' };
  if (ascii(0,4) === 'RIFF' && ascii(8,12) === 'WEBP') return { mime: 'image/webp', kind: 'image' };
  if (ascii(0,4) === 'RIFF' && ascii(8,12) === 'WAVE') return { mime: 'audio/wav', kind: 'audio' };
  if (ascii(4,8) === 'ftyp' && ['M4A ','M4B '].includes(ascii(8,12))) return { mime: 'audio/mp4', kind: 'audio' };
  if (ascii(4,8) === 'ftyp') return { mime: 'video/mp4', kind: 'video' };
  if (buffer.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))) return { mime: 'video/webm', kind: 'video' };
  if (ascii(0,4) === 'OggS') return { mime: 'audio/ogg', kind: 'audio' };
  if (ascii(0,3) === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) return { mime: 'audio/mpeg', kind: 'audio' };
  return null;
}
/** Resolve to the already validated address. Node asks for a list when `all` is set. */
export const pinnedLookup = selected => (_host, options, callback) => options?.all
  ? callback(null, [selected])
  : callback(null, selected.address, selected.family);
/** The URL and its checked address; throws for anything that is not a public web address. */
export async function publicAddress(input) {
  let url;
  try { url = new URL(input); } catch { throw new Error('Invalid URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only public HTTP(S) URLs are supported');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({address}) => !isPublicAddress(address))) throw new Error('URL must resolve to a public address');
  return { url, selected: addresses[0] };
}

/** Download a public file. Redirects are followed only when allowed, each one checked anew. */
export async function downloadMedia(input, { redirects = 0, accept = 'image/*,video/*,audio/*' } = {}) {
  const { url, selected } = await publicAddress(input);
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.get(url, { lookup: pinnedLookup(selected), timeout: 15000, headers: { 'Accept': accept, 'User-Agent': 'www2video' } }, res => {
      // A redirect is never followed blindly: its destination is validated like any URL.
      if (redirects > 0 && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume(); resolve(downloadMedia(new URL(res.headers.location, url).href, { redirects: redirects - 1, accept })); return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`Media server returned HTTP ${res.statusCode}`)); return; }
      if (Number(res.headers['content-length']) > MAX_MEDIA_BYTES) { res.destroy(); reject(new Error('Media exceeds size limit')); return; }
      let size = 0; const chunks = [];
      res.on('data', chunk => { size += chunk.length; if (size > MAX_MEDIA_BYTES) { res.destroy(new Error('Media exceeds size limit')); } else chunks.push(chunk); });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Media download timed out')));
    req.on('error', reject);
  });
}
