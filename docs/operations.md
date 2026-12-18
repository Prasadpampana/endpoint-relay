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

## Account and provider checks

Sessions last 12 hours. Owner-issued invitation codes grant the selected role once within 24 hours. Share codes privately. Removing a member revokes their sessions. Verification links last one hour. Password-reset links last 30 minutes and revoke sessions on redemption.

On a hosted installation, verify inbox delivery, registration, password reset and expiry against the configured sender. Existing accounts can request a fresh verification link.

Create a recurring Stripe price and enable the customer portal. Register /api/stripe/webhook on the public HTTPS origin for checkout.session.completed and customer.subscription.created, customer.subscription.updated and customer.subscription.deleted. Test a sandbox subscription, cancellation and webhook delivery before using live keys. Free allows three live monitors and Pro allows fifty when billing is enabled. Downgrades prevent new registrations above the limit and preserve existing monitors.

## Operational limits

The service uses open signup and a shared destination policy. Restrict access to trusted teams and monitor disk growth and scheduler load. A deployment that needs separate network policies per customer or multiple scheduler replicas requires additional infrastructure.
