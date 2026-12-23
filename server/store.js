import { DatabaseSync } from 'node:sqlite';

import { seedDemo } from './demo.js';
export function openStore(path, demo = false) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS monitors (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, url TEXT, interval INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, failures INTEGER NOT NULL DEFAULT 0,
      passes INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
      checked_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS checks (
      id INTEGER PRIMARY KEY, monitor_id INTEGER NOT NULL REFERENCES monitors(id),
      at INTEGER NOT NULL, ok INTEGER NOT NULL, latency INTEGER NOT NULL, detail TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS checks_by_monitor ON checks(monitor_id, at);
    CREATE TABLE IF NOT EXISTS incidents (
      id INTEGER PRIMARY KEY, monitor_id INTEGER NOT NULL REFERENCES monitors(id),
      opened_at INTEGER NOT NULL, acknowledged_at INTEGER, resolved_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active_incident
      ON incidents(monitor_id) WHERE resolved_at IS NULL;
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000),
      monitor TEXT NOT NULL, event TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS monitor_created AFTER INSERT ON monitors BEGIN
      INSERT INTO activity(monitor,event) VALUES(NEW.name,'Monitor created');
    END;
    CREATE TRIGGER IF NOT EXISTS monitor_changed AFTER UPDATE OF name,interval,enabled ON monitors
    WHEN OLD.name != NEW.name OR OLD.interval != NEW.interval OR OLD.enabled != NEW.enabled BEGIN
      INSERT INTO activity(monitor,event) VALUES(NEW.name, CASE
        WHEN OLD.enabled != NEW.enabled THEN CASE NEW.enabled WHEN 1 THEN 'Monitoring resumed' ELSE 'Monitoring paused' END
        ELSE 'Settings updated' END);
    END;
    CREATE TRIGGER IF NOT EXISTS incident_open AFTER INSERT ON incidents BEGIN
      INSERT INTO activity(monitor,event) SELECT name,'Incident #' || NEW.id || ' opened' FROM monitors WHERE id=NEW.monitor_id;
    END;
    CREATE TRIGGER IF NOT EXISTS incident_updated AFTER UPDATE ON incidents
    WHEN OLD.resolved_at IS NOT NEW.resolved_at OR OLD.acknowledged_at IS NOT NEW.acknowledged_at BEGIN
      INSERT INTO activity(monitor,event) SELECT name,'Incident #' || NEW.id ||
        CASE WHEN NEW.resolved_at IS NULL THEN ' acknowledged' ELSE ' resolved' END FROM monitors WHERE id=NEW.monitor_id;
    END;
  `);
  db.prepare("INSERT INTO monitors(name, interval) SELECT 'Payments API demo', 60 WHERE NOT EXISTS (SELECT 1 FROM monitors)").run();

  if (!db.prepare('PRAGMA table_info(monitors)').all().some(column => column.name === 'archived')) {
    db.exec('ALTER TABLE monitors ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
  }
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS archive_event AFTER UPDATE OF archived ON monitors
    WHEN OLD.archived != NEW.archived BEGIN
      INSERT INTO activity(monitor,event) VALUES(NEW.name,
        CASE NEW.archived WHEN 1 THEN 'Monitor archived' ELSE 'Monitor restored' END);
    END;
    CREATE TRIGGER IF NOT EXISTS target_event AFTER UPDATE OF url ON monitors
    WHEN OLD.url IS NOT NEW.url BEGIN
      INSERT INTO activity(monitor,event) VALUES(NEW.name,'Endpoint URL updated');
    END;
  `);
  function record(id, result, at = Date.now()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const monitor = db.prepare('SELECT * FROM monitors WHERE id = ? AND enabled = 1').get(id);
      if (monitor) {
        const failures = result.ok ? 0 : monitor.failures + 1;
        const passes = result.ok ? monitor.passes + 1 : 0;
        db.prepare('INSERT INTO checks(monitor_id, at, ok, latency, detail) VALUES (?, ?, ?, ?, ?)')
          .run(id, at, Number(result.ok), result.latency, result.detail);
        if (failures >= 3) {
          db.prepare('INSERT INTO incidents(monitor_id, opened_at) VALUES (?, ?) ON CONFLICT DO NOTHING').run(id, at);
        }
        if (passes >= 2) {
          db.prepare('UPDATE incidents SET resolved_at = ? WHERE monitor_id = ? AND resolved_at IS NULL').run(at, id);
        }
        const active = db.prepare('SELECT id FROM incidents WHERE monitor_id = ? AND resolved_at IS NULL').get(id);
        const status = active ? 'outage' : result.ok ? 'healthy' : 'degraded';
        db.prepare('UPDATE monitors SET failures = ?, passes = ?, status = ?, checked_at = ? WHERE id = ?')
          .run(failures, passes, status, at, id);
      }
      db.exec('COMMIT');
      return Boolean(monitor);
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function dashboard(now = Date.now()) {
    const since = now - 86400000;
    return {
      sampledAt: now,
      buckets: db.prepare(`
        SELECT monitor_id, min(23, CAST((at - ?) / 3600000 AS INTEGER)) AS slot,
          COUNT(*) AS samples, SUM(ok) AS successes
        FROM checks WHERE at >= ? AND at <= ?
        GROUP BY monitor_id, slot ORDER BY monitor_id, slot
      `).all(since, since, now),
      archived: db.prepare('SELECT * FROM monitors WHERE archived=1 ORDER BY id DESC').all(),
      monitors: db.prepare(`
        SELECT m.*, CASE WHEN m.checked_at IS NOT NULL THEN (SELECT latency FROM checks WHERE monitor_id=m.id ORDER BY id DESC LIMIT 1) END AS latency,
          (SELECT ROUND(100 * AVG(ok), 2) FROM checks WHERE monitor_id = m.id AND at >= ?) AS availability
        FROM monitors m WHERE archived=0 ORDER BY id
      `).all(since),
      incidents: db.prepare(`
        SELECT i.*, m.name FROM incidents i JOIN monitors m ON m.id = i.monitor_id
        ORDER BY i.resolved_at IS NOT NULL, i.id DESC LIMIT 100
      `).all(),
      trend: db.prepare(`
        SELECT (at / 3600000) * 3600000 AS hour, COUNT(*) AS samples, SUM(ok) AS successes, ROUND(AVG(latency)) AS latency,
          ROUND(100 * AVG(ok), 2) AS availability, m.url IS NULL AS simulated
        FROM checks c JOIN monitors m ON m.id = c.monitor_id WHERE at >= ?
        GROUP BY hour, simulated ORDER BY hour
      `).all(since)
    };
  }

  if (demo) seedDemo(db);
  return { db, record, dashboard };
}
