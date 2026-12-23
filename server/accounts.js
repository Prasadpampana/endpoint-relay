import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { services } from './services.js';

const derive = promisify(scrypt);
const secret = () => randomBytes(32).toString('hex');
const hash = value => createHash('sha256').update(value).digest('hex');

export function accounts(directory, provision, config, request) {
  const db = new DatabaseSync(join(directory, 'accounts.sqlite'));
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS teams(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE, salt TEXT, digest TEXT,
      team INTEGER NOT NULL REFERENCES teams(id), role TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, user INTEGER REFERENCES users(id) ON DELETE CASCADE, expires INTEGER);
    CREATE TABLE IF NOT EXISTS invites(digest TEXT PRIMARY KEY, team INTEGER REFERENCES teams(id),
      role TEXT, expires INTEGER);
  `);
  const service = services(db,config,request);
  for (const row of db.prepare('SELECT id FROM teams').all()) provision(row.id);
  const attempts = new Map();
  // Loopback apps on different ports share the browser's host cookie jar.
  const cookieName=req=>config.PUBLIC_ORIGIN ? 'relay' : 'relay_'+req.socket.localPort;
  function sessionToken(req) {
    const prefix=cookieName(req)+'=';
    const token=req.headers.cookie?.split(/; */).find(c=>c.startsWith(prefix))?.slice(prefix.length);
    return /^[a-f0-9]{64}$/.test(token||'') ? token : null;
  }
  function identity(req) {
    const token = sessionToken(req);
    if (!token) return null;
    return db.prepare(`SELECT u.id,u.team,u.role,u.email,t.name FROM users u
      JOIN sessions s ON u.id=s.user JOIN teams t ON u.team=t.id
      WHERE s.digest=? AND s.expires>?`).get(hash(token),Date.now()) ?? null;
  }
  async function route(req, res, send, fail, secure) {
    const path = req.url;
    const user = identity(req);
    if (req.method === 'GET' && path === '/api/me') return send(200, user && {
      ...user, billing:service.billingEnabled, status:service.subscription(user.team)?.status || 'free',
      verified:service.verified(user.id)
    });
    if (req.method === 'GET' && path === '/api/team' && user) {
      return send(200, db.prepare('SELECT id,email,role FROM users WHERE team=? ORDER BY id').all(user.team));
    }
    if (req.method !== 'POST') return fail(405,'Use POST');
    const cookie = (token, seconds) => res.setHeader('Set-Cookie',
      cookieName(req)+'=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + seconds + (secure ? '; Secure' : ''));
    if (path === '/api/logout') {
      const token = sessionToken(req);
      if (token) db.prepare('DELETE FROM sessions WHERE digest=?').run(hash(token));
      cookie('',0);
      return send(200,{ok:true});
    }
    let raw = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 4096) return fail(413,'Request too large');
    }
    let data;
    try { data = JSON.parse(raw); } catch { return fail(400,'Invalid JSON'); }
    if (!data || Array.isArray(data) || typeof data !== 'object') return fail(400,'Invalid request');
    if (path === '/api/billing') return service.billing(identity(req),data.action,send,fail);
    if (path === '/api/team') {
      const owner = identity(req);
      if (owner?.role !== 'owner') return fail(403,'Owner access required');
      if ('remove' in data) {
        if (!Number.isSafeInteger(data.remove) || data.remove<1 || Object.keys(data).length!==1) return fail(400,'Invalid member');
        const result = db.prepare("DELETE FROM users WHERE team=? AND id=? AND role!='owner'").run(owner.team,Number(data.remove));
        return result.changes ? send(200,{ok:true}) : fail(404,'Member missing');
      }
      if (Object.keys(data).some(k=>!['role','member'].includes(k))) return fail(400,'Invalid team fields');
      if (!['operator','viewer'].includes(data.role)) return fail(400,'Choose an operator or viewer');
      if ('member' in data) {
        if (!Number.isSafeInteger(data.member)) return fail(400,'Invalid member');
        const updated = db.prepare("UPDATE users SET role=? WHERE team=? AND id=? AND role!='owner'")
          .run(data.role,owner.team,data.member);
        return updated.changes ? send(200,{ok:true}) : fail(404,'Member missing');
      }
      const invite = secret();
      db.prepare('INSERT INTO invites VALUES(?,?,?,?)').run(hash(invite),owner.team,data.role,Date.now()+86400000);
      return send(201,{invite});
    }
    const email = typeof data.email==='string' ? data.email.trim().toLowerCase() : '';
    const now = Date.now();
    for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
    const key = req.socket.remoteAddress;
    // The reverse proxy shares one address. Also limit per-account attempts.
    if (secure && email) {
      const accountKey = hash(email);
      const account = attempts.get(accountKey) || {count:0,until:now+60000};
      attempts.set(accountKey,account);
      if (++account.count > 20) return fail(429,'Try again in one minute');
    }
    const entry = attempts.get(key) || {count:0,until:now+60000};
    attempts.set(key,entry);
    if (++entry.count > (secure ? 240 : 40)) return fail(429,'Try again in one minute');
    if (['/api/forgot','/api/resend','/api/verify','/api/reset'].includes(path)) {
      return service.recovery(path,data,send,fail);
    }
    if (secure && !service.emailEnabled) return fail(503,'Configure a verified email sender before signing in');
    if (!/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(email) || email.length > 254 ||
        typeof data.password !== 'string' || data.password.length < 12 || data.password.length > 256) {
      return fail(400,'Enter an email and a password of 12–256 characters');
    }
    const existing = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    const salt = existing?.salt || secret();
    const digest = await derive(data.password,salt,64);
    let id;
    if (path === '/api/login') {
      if (!existing || !timingSafeEqual(digest,Buffer.from(existing.digest,'hex'))) return fail(401,'Invalid email or password');
      id = existing.id;
      if (!db.prepare('SELECT id FROM users WHERE id=? AND digest=?').get(id,existing.digest)) return fail(401,'Sign in again');
    } else {
      if ('invite' in data && (typeof data.invite!=='string' || !data.invite.trim() || 'workspace' in data || 'demo' in data)) return fail(400,'Use an invitation code without workspace settings.');
      if ('demo' in data && typeof data.demo!=='boolean') return fail(400,'Invalid demo option');
      const name = typeof data.workspace==='string' ? data.workspace.trim() : '';
      const invite = data.invite && db.prepare('SELECT * FROM invites WHERE digest=? AND expires>?')
        .get(hash(String(data.invite).trim()),Date.now());
      if (data.invite && !invite) return fail(400,'Invitation invalid or expired');
      if (!invite && (!name || name.length > 80)) return fail(400,'Enter a workspace name');
      if (db.prepare('SELECT id FROM users WHERE email=?').get(email)) return fail(409,'Email already registered');
      db.exec('BEGIN IMMEDIATE');
      try {
        const team = invite?.team ?? db.prepare('INSERT INTO teams(name) VALUES(?)').run(name).lastInsertRowid;
        id = db.prepare('INSERT INTO users(email,salt,digest,team,role) VALUES(?,?,?,?,?)')
          .run(email,salt,digest.toString('hex'),team,invite?.role || 'owner').lastInsertRowid;
        if (invite) db.prepare('DELETE FROM invites WHERE digest=?').run(invite.digest);
        else provision(team, data.demo === true);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    if (service.emailEnabled && !service.verified(id)) {
      if (path === '/api/register' && !await service.issue({id,email},'verify')) {
        return send(200,{pending:true,deliveryFailed:true});
      }
      return send(200,{pending:true});
    }
    const session = secret();
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(session),id,Date.now()+43200000);
    cookie(session,43200);
    return send(200,{ok:true});
  }
  return {identity,route,service,ready:()=>db.prepare('SELECT id FROM teams LIMIT 1').get(),close:()=>db.close()};
}
