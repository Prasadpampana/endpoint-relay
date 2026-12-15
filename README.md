# EndpointRelay 2.0

Monitor. Detect. Automate. Resolve.

A single-server, multi-tenant application for HTTPS monitoring and incident management. Each account belongs to one workspace. A separate SQLite file per workspace keeps checks, incidents, and activity isolated. The account directory stores salted scrypt hashes, expiring session digests, and single-use invitation digests.

## Getting started

Download the Windows ZIP from [Releases](https://github.com/Prasadpampana/endpoint-relay/releases), extract it, and double-click **Start EndpointRelay.cmd**. Keep the terminal open. If the browser stays closed, use the address printed there. From source, use Node.js 24+ and run `npm start` at http://127.0.0.1:3000.

Choose **Create workspace**, enter a workspace name, email and password of at least 12 characters. The creator becomes the owner. To add another person, choose Team, select their role, generate an invitation and send the code privately. Recipients select **Join with invitation** and register with the code within 24 hours. Codes are bearer secrets. The first person to redeem a code receives its role. Owners can remove access, deleting that membership and revoking its sessions. Operators manage monitors and acknowledge incidents. Viewers read dashboards, history and reports. Sessions last 12 hours.

## Monitor a service

Set MONITOR_HOSTS to a comma-separated list of exact authorized public HTTPS hostnames before launch. The default is example.com. The allowlist applies to every tenant. Only include endpoints all tenants may check. The Monitors form displays the allowlist. Register a name, URL and interval from 30 to 86400 seconds. The scheduler measures time to response headers, treats 2xx as healthy and skips redirects. Real probes use public IPv4 addresses and port 443.

In Monitors, simulate four failures on the demo. The third creates an incident and the fourth keeps it open. In Incidents, acknowledge it. Two consecutive simulated passes resolve the incident. Verify the timeline in Activity and hourly sampled success percentages in Availability. Export CSV uses UTC timestamps and the selected source filter.

## Hosted deployment

Use a single Linux host with Docker Compose and DNS pointed at the host. Set DOMAIN to your hostname without a scheme and MONITOR_HOSTS to the authorized list in a private .env file. Run `docker compose up -d --build`. Caddy terminates HTTPS on ports 80 and 443 and forwards to the internal app. The relay-data volume holds accounts and workspace files. Stop the service before making a backup of the entire volume. Restore the files together. Run only one app replica because scheduling is in process.

This version supports open registration and trusted pilot deployments. Use an access-controlled network for a private pilot. There is no email verification, password recovery, subscription billing or per-customer resource quota. Monitor disk growth because sample history is retained. The Docker service requires PUBLIC_ORIGIN to match the external HTTPS origin. Local mode binds to loopback.

## Import v1.3 from source

Create a fresh workspace, then stop both services. Back up both data folders. Run `node scripts/import-v1.js "path/to/old/data/endpoint-relay.sqlite" owner@example.com` from the new source directory. The importer targets the named owner's empty workspace, preserves the original as .original and leaves the source intact. Restart the application. Use a separate workspace for each old installation.

## Development

Run `npm ci`, `npm test` and `node scripts/browser-smoke.js`. The browser suite uses Edge on Windows or Chrome on Linux. Tests cover session handling, workspace boundaries, revocation, incident transitions, SQLite persistence, CSV reporting and scheduled probes. Server modules live under server/, browser assets under public/, and release automation under .github/workflows/. MIT licensed.
