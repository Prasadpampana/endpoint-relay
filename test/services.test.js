import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { request as http } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../server/index.js";

test("hosted verification, recovery, subscription changes and signed events", async () => {
  const directory = await mkdtemp(join(tmpdir(), "relay-services-"));
  const origin = "https://relay.example.com";
  const email = "test@example.com";
  const password = "temporary-test-only";
  let cookie = "";
  let mail;
  let active = false,
    stripeDown = false,
    requests = 0,
    pending,
    mailDown = false,
    mails = 0,
    checkouts = 0;
  const checkoutUrl = "https://checkout.stripe.com/test";
  const config = {
    RESEND_API_KEY: "test",
    MAIL_FROM: email,
    STRIPE_SECRET_KEY: "test",
    STRIPE_PRICE_ID: "price_test",
    STRIPE_WEBHOOK_SECRET: "signing",
  };
  const request = async (url, options) => {
    if (url === "https://api.resend.com/emails") {
      mails++;
      assert.equal(options.redirect, "error");
      if (mailDown) return new Response(null, { status: 503 });
      mail = JSON.parse(options.body).text;
      return Response.json({ id: "message" });
    }
    requests++;
    if (stripeDown) return new Response(null, { status: 503 });
    if (url.includes("/checkout/sessions?"))
      return Response.json({ data: pending ? [pending] : [] });
    if (url.endsWith("/customers")) return Response.json({ id: "cus_test" });
    if (url.includes("/subscriptions?"))
      return Response.json({
        data: active
          ? [
              {
                status: "active",
                items: { data: [{ price: { id: "price_test" } }] },
              },
            ]
          : [],
      });
    if (url.endsWith("/checkout/sessions")) {
      checkouts++;
      assert.equal(options.body.get("line_items[0][price]"), "price_test");
      pending = {
        mode: "subscription",
        success_url: options.body.get("success_url"),
        metadata: { relay_price: "price_test" },
        url: checkoutUrl,
      };
      return Response.json(pending);
    }
    if (url.endsWith("/billing_portal/sessions"))
      return Response.json({ url: "https://billing.stripe.com/test" });
    throw new Error("Unexpected request");
  };
  const server = createApp({
    directory,
    origin,
    request,
    config,
    hosts: new Set(["example.com"]),
    check: async () => ({ ok: true, latency: 1, detail: "HTTP 200" }),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  async function api(path, data, expected = 200, extra = {}) {
    const req = http({
      hostname: "127.0.0.1",
      port: server.address().port,
      path: "/api/" + path,
      method: data ? "POST" : "GET",
      headers: {
        host: "relay.example.com",
        origin,
        cookie,
        "Content-Type": "application/json",
        ...extra,
      },
    });
    const response = once(req, "response");
    req.end(JSON.stringify(data));
    const [res] = await response;
    let raw = "";
    for await (const chunk of res) raw += chunk;
    assert.equal(res.statusCode, expected, raw);
    if (res.headers["set-cookie"]) {
      assert.match(res.headers["set-cookie"][0], /HttpOnly.*Secure/);
      cookie = res.headers["set-cookie"][0].split(";")[0];
    }
    return JSON.parse(raw);
  }
  try {
    assert.equal(
      (await api("register", { email, password, workspace: "QA" })).pending,
      true,
    );
    await api("dashboard", undefined, 401);
    const expired = mail.match(/#verify=(\w+)/)[1];
    const fixture = new DatabaseSync(join(directory, "accounts.sqlite"));
    await api("resend", { email });
    assert.equal(mails, 1);
    fixture.exec("UPDATE links SET expires=0; DELETE FROM mail_attempts");
    fixture.close();
    await api("verify", { token: expired }, 400);
    await api("resend", { email });
    const token = mail.match(/#verify=(\w+)/)[1];
    await api("verify", { token });
    await api("verify", { token }, 400);
    await api("login", { email, password });
    assert.equal((await api("me")).verified, true);
    const monitor = { name: "example", url: "https://example.com/" };
    for (let i = 0; i < 3; i++) await api("monitors", monitor, 201);
    await api("monitors", monitor, 409);
    assert.match(
      (await api("billing", { action: "checkout" })).url,
      /checkout\.stripe/,
    );
    assert.equal(
      (await api("billing", { action: "checkout", price: "other" })).url,
      checkoutUrl,
    );
    assert.equal(checkouts, 1);
    active = true;
    const event = {
      id: "evt_test",
      type: "customer.subscription.created",
      data: { object: { customer: "cus_test" } },
    };
    const time = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", "signing")
      .update(time + "." + JSON.stringify(event))
      .digest("hex");
    await api("stripe/webhook", event, 400, {
      "stripe-signature": "t=" + time + ",v1=bad",
    });
    await api("stripe/webhook", event, 400, {
      "stripe-signature": "t=" + (time - 3600) + ",v1=" + signature,
    });
    const headers = { "stripe-signature": "t=" + time + ",v1=" + signature };
    stripeDown = true;
    await api("stripe/webhook", event, 503, headers);
    assert.equal((await api("me")).status, "free");
    stripeDown = false;
    await api("stripe/webhook", event, 200, headers);
    const prior = requests;
    await api("stripe/webhook", event, 200, headers);
    assert.equal(requests, prior);
    assert.equal((await api("me")).status, "active");
    await api("monitors", monitor, 201);
    assert.match(
      (await api("billing", { action: "portal" })).url,
      /billing\.stripe/,
    );
    active = false;
    assert.equal((await api("billing", { action: "refresh" })).status, "free");
    await api("monitors", monitor, 409);
    assert.deepEqual(
      await api("forgot", { email: "missing@example.com" }),
      await api("forgot", { email }),
    );
    const reset = mail.match(/#reset=(\w+)/)[1];
    await api("verify", { token: reset }, 400);
    await api("reset", { token: reset, password: "short" }, 400);
    const state = new DatabaseSync(join(directory, "accounts.sqlite"));
    state.exec("DELETE FROM mail_attempts");
    state.close();
    mailDown = true;
    await api("forgot", { email });
    await api("reset", { token: reset, password: "new-test-password" });
    await api("reset", { token: reset, password: "new-test-password" }, 400);
    await api("dashboard", undefined, 401);
    await api("login", { email, password }, 401);
    await api("login", { email, password: "new-test-password" });
    assert.equal((await api("dashboard")).monitors.length, 5);
    assert.deepEqual(
      await api("register", {
        email: "another@example.com",
        password,
        workspace: "Another",
      }),
      { pending: true, deliveryFailed: true },
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
});
