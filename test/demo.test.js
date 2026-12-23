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

test('hourly strips include both window boundaries and omit older checks', () => {
 const store=openStore(':memory:');
 try{
 const now=172800000;
 for(const age of [86400001,86400000,3600000,1,0]){
 store.record(1,{ok:age!==1,detail:'Simulation',latency:22},now-age);
 }
 const {buckets}=store.dashboard(now);
 assert.deepEqual(buckets.map(r=>[r.monitor_id,r.slot,r.samples,r.successes]),[[1,0,1,1],[1,23,3,2]]);
 } finally {store.db.close();}
});
