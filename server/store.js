import { DatabaseSync } from 'node:sqlite';

export function openStore(path) {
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
  `);
  db.prepare("INSERT INTO monitors(name, interval) SELECT 'Payments API demo', 60 WHERE NOT EXISTS (SELECT 1 FROM monitors)").run();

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
      monitors: db.prepare(`
        SELECT m.*, (SELECT ROUND(100 * AVG(ok), 2) FROM checks WHERE monitor_id = m.id AND at >= ?) AS availability
        FROM monitors m ORDER BY id
      `).all(since),
      incidents: db.prepare(`
        SELECT i.*, m.name FROM incidents i JOIN monitors m ON m.id = i.monitor_id
        ORDER BY i.resolved_at IS NOT NULL, i.id DESC LIMIT 100
      `).all(),
      trend: db.prepare(`
        SELECT (at / 3600000) * 3600000 AS hour, COUNT(*) AS samples,
          ROUND(100 * AVG(ok), 2) AS availability, m.url IS NULL AS simulated
        FROM checks c JOIN monitors m ON m.id = c.monitor_id WHERE at >= ?
        GROUP BY hour, simulated ORDER BY hour
      `).all(since)
    };
  }

  return { db, record, dashboard };
}
