import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../server/store.js';

test('opt-in dataset has a consistent incident timeline with no network targets', () => {
  const store = openStore(':memory:', true);
  try {
    const {monitors, incidents, trend} = store.dashboard();
    assert.equal(monitors.length, 6);
    assert.equal(trend.reduce((sum,row) => sum + row.samples, 0), 1728);
    assert.ok(monitors.every(row => row.url === null));
    assert.equal(incidents.filter(row => row.resolved_at).length, 3);
    const open = incidents.filter(row => !row.resolved_at);
    assert.equal(open.length, 1);
    const ok = {ok:true, detail:'Simulation', latency:105};
    store.record(open[0].monitor_id, ok);
    store.record(open[0].monitor_id, ok);
    assert.ok(store.dashboard().incidents.every(row => row.resolved_at));
  } finally { store.db.close(); }
});
