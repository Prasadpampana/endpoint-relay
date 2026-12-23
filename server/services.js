import {
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual,
  createHmac,
} from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
const hash = (text) => createHash("sha256").update(text).digest("hex");
const secret = () => randomBytes(32).toString("hex");

export function services(db, config, request = fetch) {
  const {
    PUBLIC_ORIGIN: origin,
    RESEND_API_KEY: mailKey,
    MAIL_FROM: from,
    STRIPE_SECRET_KEY: key,
    STRIPE_PRICE_ID: price,
    STRIPE_WEBHOOK_SECRET: signing,
  } = config;
  const emailEnabled = Boolean(origin && mailKey && from);
  const billingEnabled = Boolean(emailEnabled && key && price && signing);
  db.exec(`
    CREATE TABLE IF NOT EXISTS verified(user INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS links(user INTEGER REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT, digest TEXT UNIQUE, expires INTEGER, PRIMARY KEY(user,purpose));
    CREATE TABLE IF NOT EXISTS mail_attempts(user INTEGER REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT, sent_at INTEGER, PRIMARY KEY(user,purpose));
    CREATE TABLE IF NOT EXISTS processed_events(id TEXT PRIMARY KEY, processed INTEGER);
    CREATE TABLE IF NOT EXISTS subscriptions(team INTEGER PRIMARY KEY REFERENCES teams(id),
      customer TEXT UNIQUE, status TEXT DEFAULT 'free');
  `);
  const verified = (id) =>
    Boolean(db.prepare("SELECT 1 FROM verified WHERE user=?").get(id));
  async function issue(user, purpose) {
    const previous = db
      .prepare("SELECT * FROM links WHERE user=? AND purpose=? AND expires>?")
      .get(user.id, purpose, Date.now());
    const last = db
      .prepare("SELECT sent_at FROM mail_attempts WHERE user=? AND purpose=?")
      .get(user.id, purpose);
    if (last && last.sent_at > Date.now() - 60000) return;
    db.prepare("INSERT OR REPLACE INTO mail_attempts VALUES(?,?,?)").run(
      user.id,
      purpose,
      Date.now(),
    );
    const token = secret();
    const reset = purpose === "reset";
    const subject = reset
      ? "Reset your EndpointRelay password"
      : "Verify your EndpointRelay email";
    const minutes = reset ? 30 : 60;
    db.prepare("INSERT OR REPLACE INTO links VALUES(?,?,?,?)").run(
      user.id,
      purpose,
      hash(token),
      Date.now() + minutes * 60000,
    );
    try {
      const response = await request("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: "Bearer " + mailKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [user.email],
          subject,
          text:
            subject +
            "\n\n" +
            origin +
            "/#" +
            purpose +
            "=" +
            token +
            "\n\nThis single-use link expires in " +
            minutes +
            " minutes. Ignore this email if you did not request it.",
        }),
      });
      if (!response.ok || !(await response.json()).id)
        throw new Error("Mail delivery failed");
      return true;
    } catch {
      if (previous)
        db.prepare("UPDATE links SET digest=?,expires=? WHERE digest=?").run(
          previous.digest,
          previous.expires,
          hash(token),
        );
      else db.prepare("DELETE FROM links WHERE digest=?").run(hash(token));
      console.error(
        "Account email delivery failed. Check sender and provider configuration.",
      );
      return false;
    }
  }
  async function recovery(path, data, send, fail) {
    if (!emailEnabled)
      return fail(503, "Account email delivery has not been configured");
    if (path === "/api/forgot" || path === "/api/resend") {
      const user = db.prepare("SELECT id,email FROM users WHERE email=?").get(
        String(data.email || "")
          .trim()
          .toLowerCase(),
      );
      if (user && (path === "/api/forgot" || !verified(user.id))) {
        void issue(user, path === "/api/forgot" ? "reset" : "verify").catch(
          () => console.error("Account mail task failed"),
        );
      }
      return send(200, { ok: true });
    }
    const purpose = path === "/api/reset" ? "reset" : "verify";
    const digest = hash(String(data.token || ""));
    if (
      !db
        .prepare(
          "SELECT 1 FROM links WHERE digest=? AND purpose=? AND expires>?",
        )
        .get(digest, purpose, Date.now())
    )
      return fail(400, "Link expired or already used. Request a fresh email.");
    let salt, passwordHash;
    if (purpose === "reset") {
      if (
        typeof data.password !== "string" ||
        data.password.length < 12 ||
        data.password.length > 256
      ) {
        return fail(400, "Use 12–256 characters");
      }
      salt = secret();
      passwordHash = (await derive(data.password, salt, 64)).toString("hex");
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const link = db
        .prepare(
          "DELETE FROM links WHERE digest=? AND purpose=? AND expires>? RETURNING user",
        )
        .get(digest, purpose, Date.now());
      if (!link) {
        db.exec("ROLLBACK");
        return fail(
          400,
          "Link expired or already used. Request a fresh email.",
        );
      }
      if (purpose === "reset") {
        db.prepare("UPDATE users SET salt=?,digest=? WHERE id=?").run(
          salt,
          passwordHash,
          link.user,
        );
        db.prepare("DELETE FROM sessions WHERE user=?").run(link.user);
      } else {
        db.prepare("INSERT OR IGNORE INTO verified VALUES(?)").run(link.user);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return send(200, { ok: true });
  }
  async function stripe(path, fields, idempotency) {
    const headers = {
      Authorization: "Bearer " + key,
      "Stripe-Version": "2024-06-20",
    };
    if (idempotency) headers["Idempotency-Key"] = idempotency;
    const response = await request("https://api.stripe.com/v1/" + path, {
      headers,
      method: fields ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      body: fields ? new URLSearchParams(fields) : undefined,
    });
    if (!response.ok) throw new Error("Stripe request failed");
    return response.json();
  }
  const subscription = (team) =>
    db.prepare("SELECT * FROM subscriptions WHERE team=?").get(team);
  // Serialize reads per customer so slow responses cannot overwrite a newer status.
  const queues = new Map();
  function reconcile(customer) {
    const previous = queues.get(customer) || Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(() => readSubscription(customer))
      .finally(() => {
        if (queues.get(customer) === next) queues.delete(customer);
      });
    queues.set(customer, next);
    return next;
  }
  async function readSubscription(customer) {
    const list = await stripe(
      "subscriptions?customer=" +
        encodeURIComponent(customer) +
        "&status=all&limit=100",
    );
    if (list.has_more) throw new Error("Incomplete subscription list");
    const matching = list.data.filter((item) =>
      item.items.data.some((line) => line.price.id === price),
    );
    const active = matching.find((item) =>
      ["active", "trialing"].includes(item.status),
    );
    const status = active?.status || matching[0]?.status || "free";
    db.prepare("UPDATE subscriptions SET status=? WHERE customer=?").run(
      status,
      customer,
    );
    return status;
  }
  async function startCheckout(customer, back) {
    const open = await stripe(
      "checkout/sessions?customer=" +
        encodeURIComponent(customer) +
        "&status=open&limit=100",
    );
    const pending = open.data.find(
      (s) =>
        s.mode === "subscription" &&
        s.metadata?.relay_price === price &&
        s.success_url === back,
    );
    if (pending) return pending;
    if (open.has_more || open.data.some((s) => s.mode === "subscription"))
      throw new Error("Another checkout is pending");
    return stripe(
      "checkout/sessions",
      {
        customer,
        mode: "subscription",
        "line_items[0][price]": price,
        "line_items[0][quantity]": 1,
        "metadata[relay_price]": price,
        success_url: back,
        cancel_url: origin + "/#billing",
      },
      "relay-checkout-" +
        hash(customer + price + back) +
        "-" +
        Math.floor(Date.now() / 1800000),
    );
  }
  const busy = new Set();
  async function billing(user, action, send, fail) {
    if (!["checkout", "portal", "refresh"].includes(action))
      return fail(400, "Invalid billing action");
    if (user?.role !== "owner") return fail(403, "Workspace owner required");
    if (!billingEnabled)
      return fail(503, "Subscriptions are not configured on this server");
    if (busy.has(user.team))
      return fail(409, "Billing request in progress. Please retry.");
    busy.add(user.team);
    try {
      let customer = subscription(user.team)?.customer;
      if (!customer) {
        if (action === "refresh") return send(200, { status: "free" });
        if (action !== "checkout")
          return fail(400, "Start a subscription first");
        const result = await stripe(
          "customers",
          { email: user.email, "metadata[workspace]": user.team },
          "relay-account-" + hash(origin + "-" + user.team),
        );
        if (!/^cus_[a-zA-Z0-9]+$/.test(result.id))
          throw new Error("Invalid customer");
        db.prepare(
          "INSERT OR IGNORE INTO subscriptions(team,customer) VALUES(?,?)",
        ).run(user.team, result.id);
        customer = subscription(user.team).customer;
      }
      const status = await reconcile(customer);
      if (action === "refresh") return send(200, { status });
      const checkout =
        action === "checkout" &&
        ["free", "canceled", "incomplete_expired"].includes(status);
      const session = checkout
        ? await startCheckout(customer, origin + "/#billing-return")
        : await stripe("billing_portal/sessions", {
            customer,
            return_url: origin + "/#billing-return",
          });
      if (!/^https:\/\/(checkout|billing)\.stripe\.com\//.test(session.url))
        throw new Error("Unexpected URL");
      return send(200, { url: session.url });
    } catch {
      return fail(502, "Billing provider unavailable. Please retry.");
    } finally {
      busy.delete(user.team);
    }
  }
  async function webhook(req, send, fail) {
    if (!billingEnabled) return fail(503, "Billing unavailable");
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 262144) return fail(413, "Event too large");
    }
    const parts = (req.headers["stripe-signature"] || "").split(",");
    const time = parts.find((p) => p.startsWith("t="))?.slice(2);
    if (
      !/^\d+$/.test(time || "") ||
      Math.abs(Date.now() / 1000 - Number(time)) > 300
    )
      return fail(400, "Invalid timestamp");
    const expected = createHmac("sha256", signing)
      .update(time + "." + raw)
      .digest();
    if (
      !parts.some(
        (p) =>
          /^v1=[a-f0-9]{64}$/.test(p) &&
          timingSafeEqual(expected, Buffer.from(p.slice(3), "hex")),
      )
    ) {
      return fail(400, "Invalid signature");
    }
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      return fail(400, "Invalid event");
    }
    if (typeof event?.id !== "string" || !event.id)
      return fail(400, "Missing event ID");
    if (
      ![
        "customer.subscription.created",
        "customer.subscription.updated",
        "customer.subscription.deleted",
        "checkout.session.completed",
      ].includes(event.type)
    )
      return send(200, { received: true });
    if (db.prepare("SELECT 1 FROM processed_events WHERE id=?").get(event.id))
      return send(200, { received: true });
    const customer = event.data?.object?.customer;
    if (
      typeof customer === "string" &&
      db
        .prepare("SELECT team FROM subscriptions WHERE customer=?")
        .get(customer)
    ) {
      try {
        await reconcile(customer);
      } catch {
        return fail(503, "Retry billing event");
      }
      db.prepare("DELETE FROM processed_events WHERE processed<?").run(
        Date.now() - 7 * 86400000,
      );
      db.prepare("INSERT OR IGNORE INTO processed_events VALUES(?,?)").run(
        event.id,
        Date.now(),
      );
    }
    return send(200, { received: true });
  }
  return {
    emailEnabled,
    billingEnabled,
    verified,
    issue,
    recovery,
    billing,
    webhook,
    subscription,
  };
}
