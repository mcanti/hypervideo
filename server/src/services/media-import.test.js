import { describe, it, expect, vi } from 'vitest';
import net from 'node:net';
import { pinnedLookup } from './media-import.js';

describe('pinnedLookup', () => {
  it('answers both lookup forms used by Node', () => {
    const lookup = pinnedLookup({ address: '203.0.113.7', family: 4 });
    const one = vi.fn(), all = vi.fn();
    lookup('example.com', {}, one);
    lookup('example.com', { all: true }, all);
    expect(one).toHaveBeenCalledWith(null, '203.0.113.7', 4);
    expect(all).toHaveBeenCalledWith(null, [{ address: '203.0.113.7', family: 4 }]);
  });
  it('is accepted by a real socket connection', async () => {
    const server = net.createServer(socket => socket.end());
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      await new Promise((resolve, reject) => {
        const socket = net.connect({ host: 'pinned.invalid', port: server.address().port, autoSelectFamily: true, lookup: pinnedLookup({ address: '127.0.0.1', family: 4 }) }, () => { socket.destroy(); resolve(); });
        socket.on('error', reject);
      });
    } finally { server.close(); }
  });
});
