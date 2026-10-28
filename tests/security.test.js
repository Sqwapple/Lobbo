import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, waitFor } from './helpers.js';
import { clientIp } from '../server/lib/http.js';

let app;
before(async () => {
  app = await startApp({ PUBLIC_URL: 'https://lobbo.test' });
});
after(async () => {
  await app?.stop();
});

test('spam limits count the address our proxies saw, not the one a visitor claims', () => {
  const req = (headers, remoteAddress = '10.0.0.7') => ({ headers, socket: { remoteAddress } });
  // On Render, Cloudflare's header wins, and a faked X-Forwarded-For changes nothing.
  const render = { trustProxy: true, cloudflare: true };
  assert.equal(clientIp(req({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.1, 203.0.113.9, 172.70.1.1' }), render), '203.0.113.9');
  // Behind another proxy, the last X-Forwarded-For entry is the one it added. Earlier ones are the visitor's claims.
  const proxy = { trustProxy: true };
  assert.equal(clientIp(req({ 'x-forwarded-for': '198.51.100.1, 203.0.113.9' }), proxy), '203.0.113.9');
  assert.equal(clientIp(req({ 'cf-connecting-ip': '198.51.100.1', 'x-forwarded-for': '203.0.113.9' }), proxy), '203.0.113.9', 'Cloudflare’s header only counts behind Cloudflare');
  // With no proxy, the headers are ignored.
  assert.equal(clientIp(req({ 'x-forwarded-for': '198.51.100.1', 'cf-connecting-ip': '198.51.100.2' })), '10.0.0.7');
  // Junk falls back to the connection's own address.
  assert.equal(clientIp(req({ 'cf-connecting-ip': 'not an address', 'x-forwarded-for': 'nope' }), render), '10.0.0.7');
  // IPv6 visitors can pick any address in their /64 block, so the block is what counts.
  assert.equal(clientIp(req({ 'cf-connecting-ip': '2001:db8:aa:bb:1:2:3:4' }), render), '2001:db8:aa:bb::/64');
  assert.equal(clientIp(req({ 'cf-connecting-ip': '2001:DB8:AA:BB::99' }), render), '2001:db8:aa:bb::/64');
  assert.equal(clientIp(req({}, '::ffff:192.0.2.5')), '192.0.2.5');
});

test('browsers are told to stick to HTTPS', async () => {
  const res = await app.client().get('/api/health');
  assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000');
});

test('IDs like __proto__ or constructor find nothing, instead of JavaScript built-ins', async () => {
  const player = await app.client().guest('CuriousCat');
  for (const id of ['__proto__', 'constructor', 'toString']) {
    assert.equal((await player.get(`/api/users/${id}`)).status, 404, id);
    assert.equal((await player.get(`/api/groups/${id}`)).status, 404, id);
    assert.equal((await player.post(`/api/groups/${id}/join`)).status, 404, id);
  }
  assert.equal((await player.get('/g/constructor')).status, 200, 'the page still loads');
  const report = await player.post('/api/reports', { userId: 'constructor', groupId: 'toString', reason: 'spam' });
  assert.equal(report.status, 400);
  assert.equal(report.data.error, 'Choose a player or group to report.');
});

test('one connection can’t hold open endless live-update streams', async () => {
  const { config } = await import('../server/config.js');
  const open = async () => {
    const controller = new AbortController();
    const res = await fetch(`${app.url}/api/events`, { signal: controller.signal });
    return { status: res.status, close: () => controller.abort() };
  };
  const streams = [];
  config.rateLimits = true;
  try {
    for (let i = 0; i < 20; i++) streams.push(await open());
    assert.ok(streams.every((stream) => stream.status === 200));
    const refused = await open();
    refused.close();
    assert.equal(refused.status, 429);

    streams.pop().close(); // closing a tab frees its place
    streams.push(await waitFor(async () => {
      const stream = await open();
      if (stream.status === 200) return stream;
      stream.close();
      return null;
    }));
  } finally {
    config.rateLimits = false;
    for (const stream of streams) stream.close();
  }
});
