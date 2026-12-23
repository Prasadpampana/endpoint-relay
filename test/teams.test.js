import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.js';

test('workspace boundaries, invite consumption, access removal and session revocation', async () => {
  const directory = await mkdtemp(join(tmpdir(),'relay-tenants-'));
  const server = createApp({directory});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const password = 'integration-only-passphrase';
  async function api(path, cookie='', data, status=200) {
    const response = await fetch(origin + '/api/' + path, {
      method:data ? 'POST' : 'GET',
      headers:{cookie,origin,'Content-Type':'application/json'},
      body:JSON.stringify(data)
    });
    const body = await response.json();
    assert.equal(response.status,status,JSON.stringify(body));
    return response.headers.get('set-cookie')?.split(';')[0] || body;
  }
  try {
    assert.equal((await fetch(origin+'/healthz')).status,200);
    await api('register','',{email:'a@example.test',workspace:{},password},400);
    await api('register','',{email:'a@example.test',workspace:'QA',invite:'',password},400);
    const a = await api('register','',{email:'a@example.test',workspace:'A',password});
    await api('billing',a,{action:'checkout'},503);
    assert.ok(a.startsWith('relay_'+server.address().port+'='));
    await api('team',a,{remove:'2'},400);
    await api('team',a,{remove:1},404);
    await api('register','',{email:'a@example.test',workspace:'Duplicate',password},409);
    const b = await api('register','',{email:'b@example.test',workspace:'B',password});
    for (let n=0;n<3;n++) await api('monitors/1/fail',a,{});
    assert.equal((await api('dashboard',a)).incidents.length,1);
    assert.equal((await api('dashboard',b)).incidents.length,0);
    assert.deepEqual(await api('monitors/1/checks',b),[]);
    await api('incidents/1/acknowledge',b,{},404);
    const {invite} = await api('team',a,{role:'viewer'},201);
    const viewer = await api('register','',{email:'viewer@example.test',password,invite});
    await api('register','',{email:'reuse@example.test',password,invite},400);
    assert.equal((await api('dashboard',viewer)).incidents.length,1);
    await api('monitors/1/pass',viewer,{},403);
    await api('monitors',viewer,{name:'Blocked',simulated:true},403);
    await api('team',viewer,{role:'operator'},403);
    const id = (await api('me',viewer)).id;
    await api('team',b,{member:id,role:'operator'},404);
    await api('team',a,{member:id,role:'owner'},400);
    await api('team',a,{member:id,role:'operator'});
    assert.equal((await api('me',viewer)).role,'operator');
    await api('monitors/1/fail',viewer,{});
    await api('team',a,{member:id,role:'viewer'});
    await api('monitors/1/fail',viewer,{},403);
    for (const method of ['PATCH','DELETE']) {
      const result = await fetch(origin+'/api/monitors/1',{method,headers:{cookie:viewer,origin}});
      assert.equal(result.status,403);
    }
    await api('team',b,{remove:id},404);
    await api('team',a,{remove:id});
    await api('dashboard',viewer,undefined,401);
    const operatorInvite = await api('team',a,{role:'operator'},201);
    const operator = await api('register','',{email:'ops@example.test',password,invite:operatorInvite.invite});
    await api('incidents/1/acknowledge',operator,{});
    await api('team',operator,{role:'operator'},403);
    await api('billing',operator,{action:'checkout'},403);
    await api('logout',a,{});
    assert.equal(await api('me',a),null);
    assert.equal(await api('me','relay=' + 'a'.repeat(64)),null);
    await api('dashboard',a,undefined,401);
    const renewed = await api('login','',{email:'a@example.test',password});
    assert.ok((await api('dashboard',renewed)).incidents[0].acknowledged_at);
  } finally {
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true,maxRetries:5});
  }
});
