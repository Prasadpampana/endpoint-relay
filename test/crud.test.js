import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/index.js';

async function start(t, check) {
  const token = 'monitor-crud-test-credential';
  const app = createApp({token,hosts:new Set(['example.com']),check});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(() => new Promise(resolve=>app.close(resolve)));
  return async (path,method='GET',data,status=200) => {
    const response = await fetch('http://127.0.0.1:'+app.address().port+'/api/'+path,{
      method, headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(data)
    });
    const result = await response.json();
    assert.equal(response.status,status,JSON.stringify(result));
    return result;
  };
}

test('monitor CRUD preserves history and rejects invalid or conflicting changes', async t => {
  const api = await start(t,async()=>({ok:true,detail:'HTTP 200',latency:42}));
  const {id} = await api('monitors','POST',{name:'Orders',url:'https://example.com/'},201);
  const path = 'monitors/'+id;
  assert.equal((await api(path)).interval,60);
  await api(path+'/run','POST');
  await api(path+'/pause','POST');
  await api(path,'PATCH',{interval:90});
  for (const input of [{name:' '},{interval:null},{interval:29},{url:'http://example.com/'},{enabled:1},{}]) {
    await api(path,'PATCH',input,400);
  }
  assert.equal((await api(path)).name,'Orders');
  await api(path,'PATCH',{name:'Checkout',url:'https://example.com/status'});
  const updated = await api(path);
  assert.equal(updated.url,'https://example.com/status');
  assert.equal(updated.interval,90);
  assert.equal(updated.checked_at,null);
  assert.equal(updated.status,'pending');
  await api(path,'DELETE');
  await api(path,'GET',undefined,404);
  await api(path,'DELETE',undefined,404);
  await api(path+'/resume','POST',undefined,404);
  await api(path,'PATCH',{name:'Hidden'},404);
  assert.equal((await api('dashboard')).archived[0].id,id);
  await api(path+'/restore','POST');
  await api(path+'/restore','POST',undefined,409);
  assert.equal((await api(path)).enabled,0);
  assert.equal((await api(path+'/checks'))[0].latency,42);
  await api(path+'/resume','POST');
  await api('monitors/1','PATCH',{url:'https://example.com/'},400);
  for (let i=0;i<3;i++) await api('monitors/1/fail','POST');
  await api('monitors/1','DELETE',undefined,409);
  assert.equal((await api('dashboard')).incidents.length,1);
});

test('in-flight checks block deletion and target replacement',async t=>{
  let release,started;
  const waiting = new Promise(resolve=>{started=resolve;});
  const gate = new Promise(resolve=>{release=resolve;});
  const api = await start(t,async()=>{
    started();
    await gate;
    return {ok:true,detail:'HTTP 200',latency:12};
  });
  const {id} = await api('monitors','POST',{name:'Locked',url:'https://example.com/'},201);
  const path = 'monitors/'+id;
  const pending = api(path+'/run','POST');
  try {
    await waiting;
    await api(path,'DELETE',undefined,409);
    await api(path,'PATCH',{url:'https://example.com/other'},409);
    await api(path+'/run','POST',undefined,409);
  } finally {
    release();
    await pending;
  }
  assert.equal((await api(path+'/checks')).length,1);
});
