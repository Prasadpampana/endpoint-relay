import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.js';

test('monitor settings and incident activity survive a service restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'endpoint-modules-'));
  const token = 'settings-test-local-token-value';
  let server;
  async function start() {
    server = createApp({token, database:join(directory, 'store.db')});
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  const stop = () => new Promise((resolve) => server.close(resolve));
  function api(path, method = 'GET', input) {
    return fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method, headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'},
      body:input && JSON.stringify(input)
    });
  }
  try {
    await start();
    assert.equal((await api('monitors/1', 'PATCH', {name:'Billing',interval:5})).status, 400);
    assert.equal((await api('monitors/1', 'PATCH', {name:'Billing',interval:90})).status, 200);
    for (const action of ['fail','fail','fail','fail','pass','pass','pause','resume']) {
      assert.equal((await api('monitors/1/' + action, 'POST')).status, 200);
    }
    await stop();
    await start();
    const {monitors,incidents} = await (await api('dashboard')).json();
    assert.equal(monitors[0].name, 'Billing');
    assert.equal(monitors[0].interval, 90);
    assert.equal(incidents.length, 1);
    assert.ok(incidents[0].resolved_at);
    const entries = await (await api('activity')).json();
    assert.deepEqual(entries.map((row) => row.event), [
      'Monitoring resumed','Monitoring paused','Incident #1 resolved','Incident #1 opened',
      'Settings updated','Monitor created'
    ]);
  } finally {
    if (server?.listening) await stop();
    await rm(directory, {recursive:true,force:true});
  }
});
