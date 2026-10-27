import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

test('a normal start clears out the sample data from a demo run', async () => {
  const demo = await startApp({ SEED_DEMO: 'true' });
  const visitor = demo.client();
  const stream = await visitor.events();
  const snapshot = await stream.next((e) => e.event === 'snapshot');
  stream.close();
  assert.ok(snapshot.data.groups.length > 10, 'demo mode fills the board');
  const real = await (await demo.client().guest('RealPlayer')).ok('POST', '/api/groups', { gameId: 'warframe', activity: 'Steel Path', size: 4 });
  await demo.stop({ keepData: true });

  const normal = await startApp({}, { dataDir: demo.dataDir });
  try {
    const live = await normal.client().events();
    const { data } = await live.next((e) => e.event === 'snapshot');
    live.close();
    assert.deepEqual(data.groups.map((g) => g.id), [real.id], 'only real groups are left');
    assert.equal((await normal.client().get('/api/users/demo-nova')).status, 404);
  } finally {
    await normal.stop();
  }
});

test('players, sessions and groups survive a restart', async () => {
  const first = await startApp();
  const host = await first.client().guest('Persistent');
  const group = await host.ok('POST', '/api/groups', { gameId: 'warframe', activity: 'Steel Path', size: 4 });
  await first.stop({ keepData: true });

  const second = await startApp({}, { dataDir: first.dataDir });
  try {
    host.base = second.url; // same cookies, new server
    const { data } = await host.get('/api/bootstrap');
    assert.equal(data.me?.gamertag, 'Persistent');
    const reloaded = await host.ok('GET', `/api/groups/${group.id}`);
    assert.equal(reloaded.role, 'host');
    assert.equal(reloaded.activity, 'Steel Path');
  } finally {
    await second.stop();
  }
});
