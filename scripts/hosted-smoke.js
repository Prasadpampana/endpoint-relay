import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp } from "../server/index.js";

// Keep the browser on a reserved HTTPS origin. All traffic ends at this test's
// loopback Express server or the two provider fixtures below.
export async function hostedSmoke(browser) {
  const origin = "https://relay.example.test";
  const directory = await mkdtemp(join(tmpdir(), "relay-hosted-"));
  const email = "test@example.com";
  const password = "temporary-test-only";
  let link,
    paid = false;
  const server = createApp({
    directory,
    origin,
    config: {
      RESEND_API_KEY: "test",
      MAIL_FROM: email,
      STRIPE_SECRET_KEY: "test",
      STRIPE_PRICE_ID: "price_test",
      STRIPE_WEBHOOK_SECRET: "signing",
    },
    request: async (url, options) => {
      if (url === "https://api.resend.com/emails") {
        link = JSON.parse(options.body).text.split("\n")[2];
        return Response.json({ id: "message" });
      }
      if (url.endsWith("/customers")) return Response.json({ id: "cus_test" });
      if (url.includes("/subscriptions?"))
        return Response.json({
          data: paid
            ? [
                {
                  status: "active",
                  items: { data: [{ price: { id: "price_test" } }] },
                },
              ]
            : [],
        });
      if (url.includes("/checkout/sessions?"))
        return Response.json({ data: [] });
      if (url.endsWith("/checkout/sessions"))
        return Response.json({ url: "https://checkout.stripe.com/test" });
      if (url.endsWith("/billing_portal/sessions"))
        return Response.json({ url: "https://billing.stripe.com/test" });
      throw Error("Unexpected provider request");
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  try {
    await page.route("**/*", async (route) => {
      const input = route.request(),
        url = new URL(input.url());
      if (url.origin !== origin) {
        if (
          [
            "https://checkout.stripe.com/test",
            "https://billing.stripe.com/test",
          ].includes(input.url())
        )
          return route.fulfill({
            body: "Provider fixture",
            contentType: "text/plain",
          });
        return route.abort();
      }
      const headers = await input.allHeaders();
      const req = request({
        hostname: "127.0.0.1",
        port: server.address().port,
        path: url.pathname + url.search,
        method: input.method(),
        headers: {
          host: url.host,
          origin: headers.origin || "",
          cookie: headers.cookie || "",
          "content-type": headers["content-type"] || "",
          "x-relay-user": headers["x-relay-user"] || "",
        },
      });
      const response = once(req, "response");
      req.end(input.postDataBuffer());
      const [res] = await response;
      const chunks = [];
      for await (const chunk of res) chunks.push(chunk);
      const out = {
        "content-type":
          res.headers["content-type"] || "application/octet-stream",
      };
      if (res.headers["set-cookie"])
        out["set-cookie"] = res.headers["set-cookie"][0];
      await route.fulfill({
        status: res.statusCode,
        headers: out,
        body: Buffer.concat(chunks),
      });
    });
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const fill = (name, value) =>
      page.getByLabel(name, { exact: true }).fill(value);
    const login = async (pass) => {
      await fill("Email", email);
      await fill("Password", pass);
      await click("Sign in");
      await page.getByRole("heading", { name: "Overview" }).waitFor();
    };
    await page.goto(origin);
    await click("Create a workspace");
    await fill("Workspace name", "QA");
    await fill("Email", email);
    await fill("Password", password);
    await click("Create workspace");
    await page.getByText(/Verify your email to sign in/).waitFor();
    assert.ok(link.startsWith(origin + "/#verify="));
    await page.goto(link);
    await click("Verify email");
    await page.getByText(/Verified. Sign in/).waitFor();
    assert.equal(new URL(page.url()).hash, "");
    await login(password);
    await page.getByRole("link", { name: "Billing" }).click();
    await click("Upgrade to Pro");
    await page.waitForURL("https://checkout.stripe.com/test");
    paid = true;
    await page.goto(origin + "/#billing-return");
    await page.getByText("Pro · QA").waitFor();
    await click("Manage subscription");
    await page.waitForURL("https://billing.stripe.com/test");
    await page.goto(origin + "/");
    await click("Sign out");
    await click("Forgot password?");
    await fill("Email", email);
    await click("Forgot password");
    await page.getByText(/Check your inbox/).waitFor();
    assert.ok(link.startsWith(origin + "/#reset="));
    await page.goto(link);
    await fill("Password", "new-test-password");
    await fill("Confirm new password", "new-test-password");
    await click("Set new password");
    await page.getByText(/Password changed/).waitFor();
    await login("new-test-password");
    console.log(
      "Hosted browser flow passed with isolated mail, checkout and portal fixtures.",
    );
  } finally {
    await page.close();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}
