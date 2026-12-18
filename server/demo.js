// This fixture runs only during explicit demo workspace creation.
export function seedDemo(db, now = Date.now()) {
  const services = [
    ["Checkout API", 142, 37, 5],
    ["Identity gateway", 68, 213, 4],
    ["Order fulfillment", 198, 0, 0],
    ["Inventory sync", 114, 4, 5],
    ["Shipping rates", 258, 0, 0],
    ["Payment webhooks", 87, 116, 6],
  ];
  const step = 300000;
  const insert = db.prepare(
    "INSERT INTO monitors(name,interval) VALUES(?,300) RETURNING id",
  );
  const sample = db.prepare(
    "INSERT INTO checks(monitor_id,at,ok,latency,detail) VALUES(?,?,?,?,?)",
  );
  const incident = db.prepare(
    "INSERT INTO incidents(monitor_id,opened_at) VALUES(?,?) RETURNING id",
  );
  const event = db.prepare(
    "INSERT INTO activity(at,monitor,event) VALUES(?,?,?)",
  );
  const events = [];
  db.exec("BEGIN IMMEDIATE");
  try {
    if (
      db.prepare("SELECT COUNT(*) AS n FROM monitors").get().n !== 1 ||
      db.prepare("SELECT 1 FROM checks LIMIT 1").get()
    )
      throw new Error("Demo requires a new workspace");
    for (const [index, [name, base, start, length]] of services.entries()) {
      const id = index === 0 ? 1 : insert.get(name).id;
      const offset = now - index * 13000;
      const active = length > 0 && start === length - 1;
      for (let age = 287; age >= 0; age--) {
        const failed = length > 0 && age <= start && age > start - length;
        const latency = Math.round(
          base *
            (1.12 +
              0.18 * Math.sin(age / 9 + index) +
              0.09 * Math.cos(age * 2)) +
            (age % 51 === 0 ? 130 : 0),
        );
        sample.run(
          id,
          offset - age * step,
          Number(!failed),
          failed ? 3100 : latency,
          failed ? "Simulated HTTP 503" : "Simulated HTTP 200",
        );
      }
      db.prepare(
        "UPDATE monitors SET name=?,interval=300,checked_at=?,status=?,failures=?,passes=? WHERE id=?",
      ).run(
        name,
        offset,
        active ? "outage" : "healthy",
        active ? length : 0,
        length ? Math.max(0, start - length + 1) : 288,
        id,
      );
      events.push([offset - 288 * step, name, "Monitor created"]);
      if (!length) continue;
      const opened = offset - (start - 2) * step;
      const ticket = incident.get(id, opened).id;
      const label = "Incident #" + ticket;
      events.push([opened, name, label + " opened"]);
      if (!active) {
        const resolved = offset - (start - length - 1) * step;
        db.prepare(
          "UPDATE incidents SET acknowledged_at=?,resolved_at=? WHERE id=?",
        ).run(opened + 97000, resolved, ticket);
        events.push(
          [opened + 97000, name, label + " acknowledged"],
          [resolved, name, label + " resolved"],
        );
      }
    }
    db.exec("DELETE FROM activity");
    for (const values of events.sort((a, b) => a[0] - b[0]))
      event.run(...values);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
