# Deployment and upgrades

## Storage and migration

Run one application replica. Scheduling runs inside the Express process. Each workspace owns a database and a scheduler. Stop the service before copying the whole data directory, including accounts.sqlite and every workspace database. Keep backups private. Check history is retained indefinitely.

For a 2.x upgrade, back up the data directory and point the new service at that directory using DATA_DIR. The Windows launcher uses the data folder beside the launcher. Version 3 reuses the existing schema. Demo fixtures are created only on request during registration.

For 1.3, create a fresh standard workspace and stop both services. From the new source checkout, run:

```sh
node scripts/import-v1.js "/path/to/old/data/endpoint-relay.sqlite" owner@example.com
```

The importer checks the destination, leaves the source intact and saves the previous workspace file with an .original suffix.

## Configuration

| Variable | Purpose |
| --- | --- |
| PORT | Local port, normally 3000. The Windows launcher can select a free port. |
| DATA_DIR | Persistent application directory, default data |
| MONITOR_HOSTS | Shared exact HTTPS host allowlist |
| PUBLIC_ORIGIN | Canonical HTTPS origin without trailing slash. Enables hosted mode and secure cookies. |
| MAIL_FROM, RESEND_API_KEY | Verified sender and server credential required for hosted registration and login |
| STRIPE_SECRET_KEY, STRIPE_PRICE_ID, STRIPE_WEBHOOK_SECRET | Optional subscription configuration |

Keep credentials in hosting secrets or a private Compose .env file. Local mode binds to loopback. Hosted mode requires a reverse proxy that preserves the external Host header.

## Docker Compose

Point DNS at a Linux host with Docker Compose. Configure DOMAIN without a scheme, the sender variables and the shared allowlist. Run `docker compose up -d --build`. Caddy terminates TLS on ports 80 and 443. Compose derives PUBLIC_ORIGIN from DOMAIN. The relay-data volume mounts at /data.

For a managed Docker host, build the repository Dockerfile, mount a writable volume at /data, set PUBLIC_ORIGIN and disable automatic sleep. The app reads PORT from the environment. Use a single replica and verify data persistence across a restart.

## Staging acceptance

Use an approved staging host, a separate empty volume, a dedicated test mailbox and a Stripe sandbox. Keep staging databases separate from production. Obtain authorization before provisioning infrastructure, connecting accounts, changing roles, enabling payments or exposing a hostname. Never put provider secrets in frontend variables, screenshots, issue reports or the repository.

1. Configure the origin and exact authorized monitor hostnames. Terminate TLS at the proxy. Keep port 3000 private and preserve Host. Only the proxy should be reachable. The service uses open registration, so restrict staging to approved testers while allowing authenticated Stripe webhook delivery by signature. A proxy login challenge on the webhook path will break delivery.
2. Use an existing Resend domain with verified DNS and a permitted From address. Supply MAIL_FROM and RESEND_API_KEY via the server secret store. Disable click tracking for account links. They use URL fragments, which must reach the browser intact. See [Resend email parameters](https://resend.com/docs/api-reference/emails/send-email).
3. Leave all Stripe settings unset for email-only staging. Otherwise use a sandbox key, a recurring price ID from that sandbox and the signing secret for this endpoint. Configure the customer portal and the events below. Startup rejects incomplete provider configuration. Presence checks do not authenticate the values.
4. Before rollout run `npm ci`, `npm test`, `npm run test:browser` and `docker compose config --quiet`. Avoid printing the expanded Compose file because it contains secrets. The project CI checks the container without external provider credentials.
5. After an authorized start, check `docker compose ps` and `curl -fsS https://YOUR_DOMAIN/healthz`. Expect HTTP 200 and `{"ok":true}`. This checks the process and account database read path only. Verify a workspace write, restart the service and confirm its history survives. Check available disk space and restore a stopped backup in isolation.
6. Use the approved mailbox to register. Confirm no dashboard access before verification. Open the email, confirm the address in the browser, then sign in. Reuse the link and expect rejection. Use Forgot password, set and confirm a new password, then check that another existing session and the previous password fail. Verify the new password succeeds. Inspect mail delivery status in Resend. Never log or paste a link containing a token. The server limits requests to one email per user and purpose per minute. A failed send can be retried through Resend verification or Forgot password.
7. With explicit approval, exercise a sandbox checkout, check that the provider shows only one subscription and verify the owner sees Pro after returning. Confirm the webhook received a 2xx response. Replay the event and check for unchanged state. Cancel through the sandbox portal and check the effective subscription status. A cancellation scheduled for the end of a period remains active until it takes effect. Confirm the Free limit after cancellation. See [Stripe webhook delivery](https://docs.stripe.com/webhooks).
8. Record the commit, environment, timestamps, redacted evidence and failures. Keep live billing and public traffic disabled until rollout is authorized. Switch all three Stripe values together for a separately approved production installation. Never reuse sandbox customer records.

## Failure handling and rollback

- Registration reports an unconfirmed send when Resend rejects a request. Recovery returns the same notice for unknown and eligible accounts. Check the provider dashboard for rejections, bounces and sender verification. Mail requests run in process, so a restart may require another request.
- The server checks the Stripe signature against the request body and rejects timestamps outside five minutes. Keep time synchronized. It rereads subscriptions for the mapped customer and configured price before updating entitlements. Failed provider reads return 503 for retry. Successful event IDs are retained for seven days. After an outage use **Billing → Update status** and inspect failed deliveries. A browser redirect alone never grants Pro.
- Alert on repeated 5xx responses, webhook retries, rejected mail, missing scheduled samples and disk pressure. Account throttling includes a shared limit of 240 attempts per minute behind the proxy. Apply client-level throttling at the ingress. The current service does not support multiple replicas.
- For rollback stop writes, take a current backup, revert to the previous tested image and verify readiness and login. Restore the pre-upgrade volume only if necessary and approved. Restoring an old snapshot can lose later changes and revive invalid sessions or tokens. Reconcile billing against Stripe after restoration.

## Account and provider checks

Sessions last 12 hours. Owner-issued invitation codes grant the selected role once within 24 hours. Share codes privately. Removing a member revokes their sessions. Verification links last one hour. Password-reset links last 30 minutes and revoke sessions on redemption.

On a hosted installation, verify inbox delivery, registration, password reset and expiry against the configured sender. Existing accounts can request a fresh verification link.

Create a recurring Stripe price and enable the customer portal. Register /api/stripe/webhook on the public HTTPS origin for checkout.session.completed and customer.subscription.created, customer.subscription.updated and customer.subscription.deleted. Test a sandbox subscription, cancellation and webhook delivery before using live keys. Free allows three live monitors and Pro allows fifty when billing is enabled. Downgrades prevent new registrations above the limit and preserve existing monitors.

## Operational limits

The service uses open signup and a shared destination policy. Restrict access to trusted teams and monitor disk growth and scheduler load. A deployment that needs separate network policies per customer or multiple scheduler replicas requires additional infrastructure.
