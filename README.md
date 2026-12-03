# EndpointRelay v1.1

**Monitor. Detect. Automate. Resolve.**

A local-first API monitoring and incident automation platform for IT operations teams. It turns repeated failed checks into a single tracked incident, then detects recovery and computes sampled availability from persisted results. This is an AI-assisted portfolio project, not a production monitoring service.

## Quick start (Windows, macOS or Linux)

Install [Node.js](https://nodejs.org/) 22.13+ (Node 24 LTS recommended). Open this folder in VS Code, open its terminal, and run:

```sh
npm ci
npm start
```

On the first launch, the terminal prints a randomly generated administrator password. Sign in at **http://127.0.0.1:3000** with `admin@local.test` and that password. Save the password privately; it is not printed again. No database installation, API key or internet access is required for the local simulation. Stop the server with Ctrl+C.

The application creates a SQLite database under `data/` (excluded from Git). If you need to start fresh, stop the server, back up the data directory and move it out of the project; restarting creates a fresh database and password. This discards access to previous data unless you restore the backup.

## Try the core workflow

1. Open **Monitors**. The initial Payments API demo monitor is explicitly simulated.
2. Click **Simulate fail** three times. The first two checks mark the monitor degraded; the third opens an incident.
3. Click a fourth time. The existing incident remains the only active incident for this monitor.
4. Open **Incidents** and acknowledge the incident.
5. Return to **Monitors**, then click **Simulate pass** twice. The first pass is insufficient for recovery; the second resolves the incident.
6. Inspect **Overview**, **Analytics**, **Activity** and **Administration** for persisted metrics, notifications and audit history. Refresh the page to see the latest results.
7. Add an actual HTTPS monitor using `https://example.com/` (only when network access is available). The scheduler checks enabled HTTPS monitors automatically. A manual Run check action is also available. The real network path has not been verified in the restricted build environment.

## Features

- Responsive light/dark operations console with six workspace sections.
- Endpoint registration, editable monitoring settings, pause/resume, recent check history, manual and scheduled checks.
- HTTPS GET checks with timeout, latency, HTTP status and sanitized error type.
- Transactional incident lifecycle, one active outage per monitor, acknowledgement, automatic recovery.
- SQLite-based availability analytics, hourly trend, source filters (simulation or HTTPS), CSV export, incident filtering, in-app incident notifications and audit history.
- Salted scrypt passwords, expiring hashed session tokens and server-side admin/operator/viewer roles, password change with other sessions revoked.
- Host allowlist and public IPv4 validation, DNS pinning, no redirects; local-only server binding.
- Built-in test runner, GitHub Actions workflow and documented API.

## Technology choices

JavaScript, HTML, CSS, Node.js native HTTP server and built-in SQLite (`node:sqlite`). No third-party npm packages are needed. The original concept called for React and Express, but those were not downloadable in the build environment. This implementation intentionally uses browser JavaScript and Node HTTP instead, so the delivered version is runnable and its backend can be tested offline. React/Express migration is future work. Node 22 may print an experimental SQLite warning.

## Architecture

```mermaid
flowchart LR
  UI[Browser console] --> API[HTTP REST routes and RBAC]
  API --> Store[SQLite store and transactions]
  API --> Probe[HTTPS probe service]
  Scheduler[In-process scheduler] --> Probe
  Probe --> Store
  Store --> Incident[Incident state transitions]
  Incident --> Events[In-app events and audit]
```

```
public/            Browser UI, CSS and frontend API client
server/index.js    HTTP routing, auth, authorization and scheduling
server/store.js    Schema, persistence, analytics and incident logic
server/probe.js    HTTPS probes and destination policy
tests/             Node test runner: unit and HTTP integration tests
docs/              Architecture, API, test and publication instructions
.github/workflows/ Continuous integration configuration
```

## Configuration

| Environment variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Local server port |
| `ADMIN_PASSWORD` | Random first-run password | Optional initial password, minimum 12 characters; never commit it |
| `MONITOR_HOSTS` | `example.com` | Comma-separated exact trusted hostnames; only approve endpoints you are authorized to monitor |

Example in PowerShell: `$env:MONITOR_HOSTS = 'example.com,api.your-authorized-domain.com'` then `npm start`. Do not put secrets in monitor URLs. The app binds to loopback by design; it is not safe to expose directly to the internet.

## Tests

```sh
npm run check
npm test
```

**13/13 automated tests passed** in Node 22.16.0. Tests cover the original lifecycle and permissions, configuration edits, password changes, database persistence, analytics filtering, HTTP assets and scheduled checks using an injected probe. See [executed test evidence](docs/TEST_RESULTS.txt). An optional Chromium browser smoke test is included; execution was blocked at navigation in the build environment. See [test plan](docs/TEST_PLAN.md).

## Documentation

- [Architecture and business logic](docs/ARCHITECTURE.md)
- [REST API](docs/API.md)
- [Testing checklist](docs/TEST_PLAN.md)
- [Publishing to GitHub](docs/PUBLISH.md)
- [Release notes](CHANGELOG.md)
- [Developer contribution exercises](docs/LEARNING.md)

## Limitations and roadmap

This is a single-process local prototype, not security-audited or production-hardened. Availability is sampled check success, not exact time-based uptime; dashboard analytics combine clearly marked demo and live check records; the Analytics page can filter them separately. No external notification delivery, SLA contracts, ServiceNow integration, password reset, monitor URL/mode editing, deletion, long-term retention, or hosted demo is included. HTTPS probes, CI on GitHub, mobile browser rendering and Windows execution still need verification. Add retention, rate limits, per-monitor analytics, HTTPS deployment protections and a dedicated security review before considering production use.

## Development disclosure

The initial implementation, documentation and automated tests were generated with AI assistance. Individual contributions should be described accurately, with real commits for changes made and tests actually performed. No employer or customer data is included.

Licensed under the MIT License.
