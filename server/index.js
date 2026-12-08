import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openStore } from './store.js';
import { parseTarget, probe } from './probe.js';

const assets = {
  '/': ['text/html', 'index.html'],
  '/app.js': ['text/javascript', 'app.js'],
  '/styles.css': ['text/css', 'styles.css']
};
export function createApp({ token, database = ':memory:', hosts = new Set(), check = probe }) {
  if (!token || token.length < 24) throw new Error('Set a token with at least 24 characters');
  const { db, record, dashboard } = openStore(database);
  const hash = (value) => createHash('sha256').update(value).digest();
  const credential = hash('Bearer ' + token);
  const running = new Map();
  function run(monitor) {
    if (!monitor?.enabled || !monitor.url || running.has(monitor.id) || running.size >= 4) return null;
    const pending = Promise.resolve().then(() => check(monitor.url, hosts))
      .then((result) => record(monitor.id, result)).finally(() => running.delete(monitor.id));
    running.set(monitor.id, pending);
    return pending;
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const send = (status, data) => res.writeHead(status, {'Content-Type': 'application/json'}).end(JSON.stringify(data));
    const fail = (status, error) => send(status, { error });
    const path = req.url;
    const method = req.method;
    try {
      if (!['127.0.0.1','localhost'].includes((req.headers.host ?? '').split(':')[0])) return fail(403, 'Loopback required');
      if (method === 'GET' && Object.hasOwn(assets, path)) {
        const [type, file] = assets[path];
        return res.writeHead(200, {'Content-Type': type + '; charset=utf-8'})
          .end(readFileSync(new URL('../public/' + file, import.meta.url)));
      }
      if (!timingSafeEqual(credential, hash(req.headers.authorization ?? ''))) return fail(401, 'Valid token required');
      if (method === 'GET' && path === '/api/dashboard') return send(200, {...dashboard(), allowedHosts:[...hosts].sort()});
      if (method === 'GET' && path === '/api/activity') return send(200,
        db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 100').all());
      const settings = /^\/api\/monitors\/(\d+)$/.exec(path);
      if ((method === 'POST' && path === '/api/monitors') || (method === 'PATCH' && settings)) {
        if (req.headers['content-type'] !== 'application/json') return fail(415, 'Use application/json');
        let raw = '';
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 8192) return fail(413, 'Body too large');
        }
        let input;
        try { input = JSON.parse(raw); } catch { return fail(400, 'Invalid JSON'); }
        const name = typeof input?.name === 'string' ? input.name.trim() : '';
        const url = parseTarget(input?.url, hosts);
        const interval = input?.interval ?? 60;
        if (!name || name.length > 80 || (!settings && !url) || !Number.isInteger(interval) || interval < 30 || interval > 86400) {
          return fail(400, 'Supply a name, authorized HTTPS URL and interval between 30 and 86400 seconds');
        }
        if (settings) {
          const row = db.prepare('UPDATE monitors SET name=?, interval=? WHERE id=? RETURNING id')
            .get(name, interval, Number(settings[1]));
          return row ? send(200, row) : fail(404, 'Monitor missing');
        }
        return send(201, db.prepare('INSERT INTO monitors(name,url,interval) VALUES(?,?,?) RETURNING id')
          .get(name, url.href, interval));
      }
      const route = /^\/api\/monitors\/(\d+)\/(checks|run|pass|fail|pause|resume)$/.exec(path);
      if (route) {
        const [, id, action] = route;
        const monitor = db.prepare('SELECT * FROM monitors WHERE id=?').get(Number(id));
        if (!monitor) return fail(404, 'Monitor missing');
        if (method === 'GET' && action === 'checks') return send(200,
          db.prepare('SELECT * FROM checks WHERE monitor_id=? ORDER BY id DESC LIMIT 30').all(monitor.id));
        if (method === 'POST') {
          if (action === 'pause' || action === 'resume') {
            if (running.has(monitor.id)) return fail(409, 'Check in progress');
            db.prepare('UPDATE monitors SET enabled=? WHERE id=?').run(Number(action === 'resume'), monitor.id);
          } else if (action === 'run') {
            if (!(await run(monitor))) return fail(409, 'Check unavailable');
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
    } catch (error) {
      console.error(error);
      return fail(500, 'Request failed');
    }
  });
  const scheduler = setInterval(() => {
    const due = db.prepare('SELECT * FROM monitors WHERE enabled=1 AND url IS NOT NULL AND (checked_at IS NULL OR checked_at + interval*1000 <= ?) ORDER BY checked_at')
      .all(Date.now());
    for (const monitor of due) run(monitor)?.catch(console.error);
  }, 1000);
  scheduler.unref();
  server.once('close', async () => {
    clearInterval(scheduler);
    await Promise.allSettled(running.values());
    db.close();
  });
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync('data', { recursive: true });
  const token = process.env.ADMIN_TOKEN || randomBytes(24).toString('hex');
  const hosts = new Set((process.env.MONITOR_HOSTS || 'example.com').split(',').map((host) => host.trim().toLowerCase()));
  const server = createApp({token, hosts, database: 'data/endpoint-relay.sqlite'});
  if (process.argv.includes('--stdio-lifetime')) {
    process.stdin.resume();
    process.stdin.once('end', () => server.close());
  }
  const launchBrowser = process.argv.includes('--open') && process.platform === 'win32';
  const port = Number(process.env.PORT ?? (launchBrowser ? 0 : 3000));
  server.listen(port, '127.0.0.1', () => {
    console.log('EndpointRelay at http://127.0.0.1:' + server.address().port);
    if (!process.env.ADMIN_TOKEN) console.log('Session token: ' + token);
    if (launchBrowser && !process.argv.includes('--no-browser')) {
      const origin = 'http://127.0.0.1:' + server.address().port;
      const url = process.env.ADMIN_TOKEN ? origin : origin + '/#session=' + token;
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:ENDPOINTRELAY_URL'], {windowsHide:true, stdio:'ignore', env:{...process.env, ENDPOINTRELAY_URL:url}});
      child.on('exit', (code) => { if (code) console.log('Open the local address printed above to sign in.'); });
      child.on('error', () => console.log('Open the local address printed above to sign in.'));
    }
  });
}

