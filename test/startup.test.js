import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("hosted startup rejects partial configuration before listening", () => {
  for (const [env, reason] of [
    [{ PUBLIC_ORIGIN: "http://relay.example.test" }, /canonical HTTPS/],
    [{ PUBLIC_ORIGIN: "https://relay.example.test" }, /RESEND_API_KEY/],
    [
      {
        PUBLIC_ORIGIN: "https://relay.example.test",
        MAIL_FROM: "test@example.com",
        RESEND_API_KEY: "test",
        STRIPE_PRICE_ID: "price_test",
      },
      /all three Stripe/,
    ],
  ]) {
    const result = spawnSync(process.execPath, ["server/index.js"], {
      env: { ...env, PORT: "0" },
      encoding: "utf8",
      timeout: 20000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
    assert.doesNotMatch(result.stdout, /EndpointRelay at/);
  }
});
