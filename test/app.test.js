import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/index.js';
import { parseTarget } from '../server/probe.js';

const token = 'test-only-token-long-enough';
const hosts = new Set(['example.com']);
test('validates monitoring destinations', () => {
  assert.equal(parseTarget('https://example.com/health', hosts).pathname, '/health');
  for (const value of ['http://example.com', 'https://example.com.evil.test', 'https://127.0.0.1',
    'https://a@example.com', 'https://example.com:8443', 'https://example.com/?secret=x']) {
    assert.equal(parseTarget(value, hosts), null);
  }
});
test('HTTP authorization, dispatch, incident deduplication, recovery and availability', async (t) => {
  const server = createApp({token, hosts, check: async () => ({ok:true, latency:1, detail:'HTTP 200'})});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((done) => server.close(done)));
  const root = 'http://127.0.0.1:' + server.address().port;
  const api = (path, method = 'GET', data) => fetch(root + '/api/' + path, {
    method, headers: {Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
    body: data && JSON.stringify(data)
  });
  assert.match(await (await fetch(root)).text(), /EndpointRelay/);
  assert.equal((await fetch(root + '/api/dashboard')).status, 401);
  assert.equal((await api('monitors/1/checks', 'POST')).status, 405);
  assert.deepEqual(await (await api('monitors/1/checks')).json(), []);
  for (let attempt = 0; attempt < 4; attempt++) assert.equal((await api('monitors/1/fail', 'POST')).status, 200);
  const active = await (await api('dashboard')).json();
  assert.equal(active.incidents.length, 1);
  assert.equal((await api('incidents/' + active.incidents[0].id + '/acknowledge', 'POST')).status, 200);
  await api('monitors/1/pass', 'POST');
  assert.equal((await (await api('dashboard')).json()).incidents[0].resolved_at, null);
  await api('monitors/1/pass', 'POST');
  const recovered = await (await api('dashboard')).json();
  assert.ok(recovered.incidents[0].resolved_at);
  assert.ok(recovered.incidents[0].acknowledged_at);
  assert.equal(recovered.monitors[0].availability, 33.33);
  const created = await api('monitors', 'POST', {name:'Example',url:'https://example.com/'});
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const deadline = Date.now() + 5000;
  let checks = [];
  while (!checks.length && Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 100));
    checks = await (await api('monitors/' + id + '/checks')).json();
  }
  assert.equal(checks[0]?.detail, 'HTTP 200');
});
