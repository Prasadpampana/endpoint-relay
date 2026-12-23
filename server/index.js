import express from 'express';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openStore } from './store.js';
import { parseTarget, probe } from './probe.js';

import { accounts } from './accounts.js';
import { join } from 'node:path';

function workspace(database, hosts, check, demo = false) {
  const { db, record, dashboard } = openStore(database, demo);
  const running = new Map();
  function run(monitor) {
    if (!monitor?.enabled || !monitor.url || running.has(monitor.id) || running.size >= 4) return null;
    const pending = Promise.resolve().then(() => check(monitor.url, hosts))
      .then((result) => record(monitor.id, result)).finally(() => running.delete(monitor.id));
    running.set(monitor.id, pending);
    return pending;
  }

  async function handle(req, send, fail, limit = Infinity, canWrite = () => true) {
    const path = req.url;
    const method = req.method;
    if (method === 'GET' && path === '/api/dashboard') return send(200, {...dashboard(), allowedHosts:[...hosts].sort()});
    if (method === 'GET' && path === '/api/activity') return send(200,
      db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 100').all());
    const settings = /^\/api\/monitors\/(\d+)$/.exec(path);
    const restoring = /^\/api\/monitors\/(\d+)\/restore$/.exec(path);
    const full = () => db.prepare('SELECT COUNT(*) AS count FROM monitors WHERE url IS NOT NULL AND archived=0').get().count >= limit;
    if ((settings && ['GET','DELETE'].includes(method)) || (restoring && method === 'POST')) {
      const id = Number((settings || restoring)[1]);
      const monitor = db.prepare('SELECT * FROM monitors WHERE id=?').get(id);
      if (!monitor || (monitor.archived && !restoring)) return fail(404,'Monitor missing');
      if (method === 'GET') return send(200,monitor);
      if (running.has(id)) return fail(409,'A check is running. Retry when it finishes.');
      if (monitor.status === 'outage') return fail(409,'Recover the active incident before archiving.');
      if (restoring && !monitor.archived) return fail(409,'Monitor is already active');
      if (restoring && monitor.url && full()) return fail(409,'Workspace monitor limit reached');
      db.prepare('UPDATE monitors SET archived=?,enabled=0 WHERE id=?').run(restoring ? 0 : 1,id);
      return send(200,{id,archived:!restoring});
    }
    if ((method === 'POST' && path === '/api/monitors') || (method === 'PATCH' && settings)) {
      if (!req.is('application/json')) return fail(415, 'Use application/json');
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8192) return fail(413, 'Body too large');
      }
      let input;
      try { input = JSON.parse(raw); } catch { return fail(400, 'Invalid JSON'); }
      if (!canWrite()) return fail(403,'Access changed. Refresh your workspace.');
      const current = settings && db.prepare('SELECT * FROM monitors WHERE id=? AND archived=0').get(Number(settings[1]));
      if (settings && !current) return fail(404,'Monitor missing');
      const simulated = !settings && input?.simulated === true;
      const fields = simulated ? ['name','simulated'] : ['name','interval','url'];
      if (!input || Array.isArray(input) || typeof input !== 'object' || !Object.keys(input).length ||
          Object.keys(input).some(key => !fields.includes(key))) return fail(400,'Invalid monitor fields');
      const name = input.name === undefined ? current?.name : typeof input.name === 'string' ? input.name.trim() : '';
      const url = parseTarget(input?.url, hosts);
      const interval = input.interval === undefined ? current?.interval ?? 60 : input.interval;
      if (!name || name.length > 80) return fail(400,'Enter a monitor name of 1 to 80 characters.');
      if (!Number.isInteger(interval) || interval < 30 || interval > 86400) return fail(400,'Use a whole number of seconds between 30 and 86400.');
      if (!settings && !simulated && !url) return fail(400,'Use an allowed HTTPS host without credentials, custom port, query or fragment.');
      if (simulated) return send(201,db.prepare('INSERT INTO monitors(name,interval) VALUES(?,60) RETURNING id').get(name));
      if (settings) {
        if ('url' in input && (!current.url || !url)) return fail(400,'Use an allowed HTTPS endpoint');
        const target = url?.href ?? current.url;
        if (target !== current.url && (running.has(current.id) || current.status === 'outage')) {
          return fail(409,'Wait for the check or active incident to finish before changing the URL.');
        }
        const row = db.prepare(`UPDATE monitors SET name=?, interval=?, url=?,
          checked_at=CASE WHEN url IS ? THEN checked_at END,
          status=CASE WHEN url IS ? THEN status ELSE 'pending' END,
          failures=CASE WHEN url IS ? THEN failures ELSE 0 END,
          passes=CASE WHEN url IS ? THEN passes ELSE 0 END
          WHERE id=? RETURNING id`).get(name,interval,target,target,target,target,target,current.id);
        return row ? send(200, row) : fail(404, 'Monitor missing');
      }
      if (full()) {
        return fail(409,'Workspace monitor limit reached. Contact your workspace owner.');
      }
      return send(201, db.prepare('INSERT INTO monitors(name,url,interval) VALUES(?,?,?) RETURNING id')
        .get(name, url.href, interval));
    }
    const route = /^\/api\/monitors\/(\d+)\/(checks|run|pass|fail|pause|resume)$/.exec(path);
    if (route) {
      const [, id, action] = route;
      const monitor = db.prepare('SELECT * FROM monitors WHERE id=? AND archived=0').get(Number(id));
      if (!monitor) return fail(404, 'Monitor missing');
      if (method === 'GET' && action === 'checks') return send(200,
        db.prepare('SELECT * FROM checks WHERE monitor_id=? ORDER BY id DESC LIMIT 30').all(monitor.id));
      if (method === 'POST') {
        if (action === 'pause' || action === 'resume') {
          if (running.has(monitor.id)) return fail(409, 'Check in progress');
          db.prepare('UPDATE monitors SET enabled=? WHERE id=?').run(Number(action === 'resume'), monitor.id);
        } else if (action === 'run') {
          if (!(await run(monitor))) return fail(409, 'Check unavailable. Resume the HTTPS monitor or wait for the current check to finish.');
        } else if (action === 'pass' || action === 'fail') {
          if (monitor.url || !monitor.enabled) return fail(409, 'Simulation unavailable');
          record(monitor.id, {ok: action === 'pass', latency: 0, detail: 'Simulation'});
        } else return fail(405, 'Use GET for check history');
        return send(200, {ok:true});
      }
    }
    const incident = /^\/api\/incidents\/(\d+)\/acknowledge$/.exec(path);
    if (method === 'POST' && incident) {
      const updated = db.prepare('UPDATE incidents SET acknowledged_at=COALESCE(acknowledged_at,?) WHERE id=? AND resolved_at IS NULL RETURNING id')
        .get(Date.now(), Number(incident[1]));
      return updated ? send(200, updated) : fail(404, 'Active incident missing');
    }
    return fail(404, 'Route missing');
  
  }
  const scheduler = setInterval(() => {
    const due = db.prepare('SELECT * FROM monitors WHERE enabled=1 AND url IS NOT NULL AND (checked_at IS NULL OR checked_at + interval*1000 <= ?) ORDER BY checked_at')
      .all(Date.now());
    for (const monitor of due) run(monitor)?.catch(console.error);
  }, 1000);
  scheduler.unref();

  async function close() {
    clearInterval(scheduler);
    await Promise.allSettled(running.values());
    db.close();
  }
  return {handle,close};
}

export function createApp({token, database=':memory:', directory, hosts=new Set(), check=probe, origin, config={}, request}) {
  const spaces = new Map();
  function provision(id, demo = false) {
    spaces.set(id,workspace(join(directory,'workspace-' + id + '.sqlite'),hosts,check,demo));
  }
  const users = directory ? accounts(directory,provision,{...config,PUBLIC_ORIGIN:origin},request) : null;
  if (!users) {
    if (!token || token.length < 24) throw new Error('Invalid legacy credential');
    spaces.set(0,workspace(database,hosts,check));
  }
  const hash = value => createHash('sha256').update(value).digest();
  const credential = hash('Bearer ' + token);
  const app = express();
  app.disable('x-powered-by');
  app.use((req,res,next) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (origin ? req.headers.host !== new URL(origin).host : !['127.0.0.1','localhost'].includes(req.hostname)) {
      return res.status(403).json({error:'Invalid host'});
    }
    next();
  });
  app.get('/api/features', (req,res)=>res.json({email:Boolean(users?.service.emailEnabled)}));
  app.get('/healthz', (req,res) => {
    try {
      users?.ready();
      res.json({ok:true});
    } catch {res.status(503).json({ok:false});}
  });
  app.use(express.static(join(import.meta.dirname,'../dist'),{index:'index.html',redirect:false}));
  app.post('/api/stripe/webhook', async (req,res,next) => {
    if (!users) return next();
    const send = (code,body) => res.status(code).json(body);
    await users.service.webhook(req,send,(code,error)=>send(code,{error}));
  });
  app.use((req,res,next) => {
    if (users && req.method !== 'GET' && req.headers.origin !== (origin || 'http://' + req.headers.host)) {
      return res.status(403).json({error:'Same-origin request required'});
    }
    next();
  });
  app.all('/api/{*route}', async (req,res) => {
    const send = (status,data) => res.status(status).json(data);
    const fail = (status, error) => send(status, { error });
    const path = req.url;
    const method = req.method;
    try {
      if (!users) {
        if (!timingSafeEqual(credential,hash(req.headers.authorization || ''))) return fail(401,'Valid token required');
        return await spaces.get(0).handle(req,send,fail);
      }
      if (req.headers['x-relay-user'] && String(users.identity(req)?.id) !== req.headers['x-relay-user']) {
        return fail(401,'Session changed');
      }
      if (origin && users.identity(req) && !users.service.verified(users.identity(req).id) &&
          !['/api/login','/api/logout','/api/register','/api/forgot','/api/resend','/api/reset','/api/verify'].includes(path)) {
        return path === '/api/me' ? send(200,null) : fail(403,'Verify your email');
      }
      if (['/api/login','/api/register','/api/me','/api/logout','/api/team','/api/forgot','/api/resend','/api/reset','/api/verify','/api/billing'].includes(path)) {
        return await users.route(req,res,send,fail,Boolean(origin));
      }
      const user = users.identity(req);
      if (!user) return fail(401,'Sign in again');
      if (method !== 'GET' && user.role === 'viewer') return fail(403,'Read-only access');
      const paid = ['active','trialing'].includes(users.service.subscription(user.team)?.status);
      const limit = users.service.billingEnabled ? (paid ? 50 : 3) : Infinity;
      return await spaces.get(user.team).handle(req,send,fail,limit,()=>{
        const current=users.identity(req);
        return current?.id===user.id && current.team===user.team && current.role!=='viewer';
      });
    } catch (error) {
      console.error('API request failed');
      return fail(500, 'Request failed');
    }
  });
  app.use((req,res)=>res.status(404).json({error:'Route missing'}));
  app.use((error,req,res,next)=>{
    if (res.headersSent) return next(error);
    res.status(error instanceof SyntaxError ? 400 : 500).json({error:'Request failed'});
  });
  const server = createServer(app);
  server.once('close', () => {
    users?.close();
    for (const space of spaces.values()) space.close();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = process.env.DATA_DIR || 'data';
  const origin = process.env.PUBLIC_ORIGIN;
  if (origin && (!origin.startsWith('https://') || new URL(origin).origin !== origin)) throw new Error('Use a canonical HTTPS origin');
  if (origin && (!process.env.RESEND_API_KEY?.trim() || !process.env.MAIL_FROM?.trim())) throw Error('Hosted mode requires RESEND_API_KEY and MAIL_FROM');
  const stripeSettings=['STRIPE_PRICE_ID','STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET'].filter(name=>process.env[name]?.trim());
  if(stripeSettings.length && (!origin || stripeSettings.length!==3)) throw Error('Stripe requires hosted mode and all three Stripe settings');
  const hosts = new Set((process.env.MONITOR_HOSTS || 'example.com').split(',').map(host=>host.trim().toLowerCase()));
  mkdirSync(directory,{recursive:true});
  const server = createApp({directory,hosts,origin,config:process.env});
  if (process.argv.includes('--stdio-lifetime')) {
    process.stdin.resume();
    process.stdin.once('end', () => server.close());
  }
  const launchBrowser = process.argv.includes('--open') && process.platform === 'win32';
  const port = Number(process.env.PORT ?? (launchBrowser ? 0 : 3000));
  server.listen(port, origin ? '0.0.0.0' : '127.0.0.1', () => {
    console.log('EndpointRelay at http://127.0.0.1:' + server.address().port);
    if (launchBrowser && !process.argv.includes('--no-browser')) {
      const origin = 'http://127.0.0.1:' + server.address().port;
      const url = origin;
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:ENDPOINTRELAY_URL'], {windowsHide:true, stdio:'ignore', env:{...process.env, ENDPOINTRELAY_URL:url}});
      child.on('exit', (code) => { if (code) console.log('Open the local address printed above to sign in.'); });
      child.on('error', () => console.log('Open the local address printed above to sign in.'));
    }
  });
}
