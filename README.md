# EndpointRelay

[![CI](https://github.com/Prasadpampana/endpoint-relay/actions/workflows/ci.yml/badge.svg)](https://github.com/Prasadpampana/endpoint-relay/actions/workflows/ci.yml)
[Windows release](https://github.com/Prasadpampana/endpoint-relay/releases/latest) · [Deployment and upgrades](docs/operations.md)

EndpointRelay checks HTTPS services on a schedule and turns consecutive failures into incidents. Operators can acknowledge an outage, inspect the underlying checks and follow recovery. Each workspace has a separate SQLite database.

## Hosted accounts and subscriptions

Hosted mode requires HTTPS and a verified sender. It sends verification and reset links through Resend. Owners can use Stripe Checkout and the customer portal when billing is configured. Local Windows mode works without those services. See the [deployment and acceptance checklist](docs/operations.md#staging-acceptance) before enabling hosted access.

## Run the application

**Windows x64** — Download the Windows ZIP from Releases, extract the entire folder and double-click **Start EndpointRelay.cmd**. The archive includes Node.js, the compiled React interface and the Express runtime dependencies. Keep the terminal open during monitoring. If the browser stays closed, open the local URL printed in the terminal.

**From source** — Install Node.js 24 or later and npm. From a clean checkout:

```sh
npm ci
npm start
```

Open http://127.0.0.1:3000. The start script runs Vite before starting Express. For frontend changes, run `npm run build` and reload the browser. Server changes require a restart.

## Read the overview

Select **Live HTTPS** to exclude simulations from the metrics, response chart, status ring and endpoint list. Workspace activity always includes both sources. The chart shows hourly means for hours with samples. Hover or use the arrow keys to inspect a point.

Each strip runs from 24 hours ago on the left to now on the right. A red block means at least one check failed in that hour. A single failure can turn a block red without opening an incident. Gray hours have no samples and do not reduce availability. Archived monitors retain historical checks in reporting.

## Test a monitor on Windows

Extract the portable ZIP to a separate folder. Each folder has its own data directory. Keep the terminal open and use the URL it prints. Local logins are scoped to the launcher port. Sign in again when the port changes.

1. In **Monitors**, select **Live HTTPS** and enter an authorized URL such as `https://example.com/` if listed. Use a whole number between 30 and 86400 seconds. Choose **Manual simulation** for offline checks.
2. Open **History** to see results. Use **Run check** for HTTPS or the pass and fail buttons for a simulation. Network errors count as failures.
3. **Settings** lets you rename a monitor or edit its live target and interval. Changing the URL clears current status and latency. Earlier history and availability stay with the monitor.
4. **Archive** retains history. Expand **Archived monitors**, select **Restore** and then **Resume**. Active incidents must recover before archiving or replacing the target.

Local mode does not send email or offer checkout. To require a real HTTP 200 during browser tests, set `REQUIRE_LIVE_PROBE=1` in a network-enabled test environment.

## Walk through an outage

1. Choose **Create workspace**. Enter a workspace name, email and a password of at least 12 characters. Check **Include 24 hours of simulated service data**.
2. Open **Overview**. The six synthetic services include checkout, identity, fulfillment, inventory, shipping and payment webhooks. The dataset contains 288 five-minute samples per service. All timestamps are relative to workspace creation.
3. In **Incidents**, acknowledge the open Inventory sync incident. Under **Monitors**, open its history to inspect the simulated HTTP 503 responses.
4. Select **Simulate pass** once. The outage stays open. Select it again and check **Activity** for the resolution event.
5. Open **Availability**, choose **Simulation** and export the hourly CSV. Exported timestamps are UTC. The console uses browser-local time.

Demo history is generated once, contains no customer records and makes no network requests. A standard workspace starts with the single Payments API simulator. Existing workspaces retain their records.

## Monitor an HTTPS endpoint

Set `MONITOR_HOSTS` before starting the server. It accepts comma-separated exact hostnames and defaults to `example.com`. Only allow endpoints every workspace on the instance is authorized to check.

In **Monitors**, enter the service name, HTTPS URL and a check interval between 30 and 86,400 seconds. The scheduler picks up the monitor automatically. **Run check** requests an immediate sample. The probe accepts 2xx response headers, follows no redirects and measures time to headers. It uses the standard HTTPS port and validates the resolved IPv4 destination before connecting. URLs containing credentials, queries or fragments are rejected.

| Observation | Result |
| --- | --- |
| First or second consecutive failure | Monitor becomes degraded |
| Third consecutive failure | One incident opens |
| Further failures | Existing incident stays active |
| Operator acknowledges | Acknowledgement time is recorded |
| Two consecutive passes during outage | Incident resolves automatically |

A partial unique index prevents duplicate active incidents. Check insertion and state changes commit together. Availability is successful checks divided by observed checks over 24 hours. Paused time generates no samples. Response-time summaries weight each group by sample count.

Changing the endpoint resets its streak counters and retains monitor history. Archive stops scheduling and preserves historical reporting. Restore returns the monitor paused. Active incidents and in-flight checks block archiving and target changes.

## Architecture

| Location | Responsibility |
| --- | --- |
| `client/main.jsx` | React entry point, authentication, navigation and workspace refresh |
| `client/modules.jsx`, `client/extra.jsx` | Health dashboard, charts, monitor editor, incidents, reports, team and billing |
| `server/index.js` | Express routing, origin checks, authorization, static assets and scheduler |
| `server/store.js`, `server/demo.js` | SQLite schema, lifecycle transactions, analytics and sample data |
| `server/accounts.js`, `server/services.js` | Account sessions, invitations, verification, password reset and Stripe integration |

The browser calls same-origin JSON endpoints. The server chooses the workspace from the authenticated session. An owner manages billing and membership. Operators manage endpoints and acknowledge incidents. Viewers have read access. Each account belongs to one workspace.

## Tests

```sh
npm test
npm run test:browser
```

The first command builds the frontend and runs the Node test suite. The browser script uses an isolated application directory and launches Edge on Windows or Chrome on Linux. Set `CHROMIUM_PATH` to override the browser executable. The live check exercises network dispatch and can record a failed connection. The hosted browser test routes a reserved HTTPS origin to an isolated Express server and intercepts provider traffic. It covers registration, email verification, checkout return, portal navigation and password recovery. Automated email and payment tests use injected responses. They cannot establish deliverability or prove a payment was processed.

CI builds and tests the portable Windows archive and validates the Linux container. A successful versioned push to main publishes the ZIP through GitHub Releases.

[MIT license](LICENSE)
