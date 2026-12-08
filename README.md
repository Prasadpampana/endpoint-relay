# EndpointRelay

**Monitor. Detect. Automate. Resolve.**

EndpointRelay monitors authorized HTTPS endpoints, opens one incident after three consecutive failed checks, and resolves the incident after two consecutive successful checks. SQLite persists monitor state, check history, and incidents.

## Run locally

For Windows x64, the portable ZIP includes Node.js. Extract the entire archive and double-click **Start EndpointRelay.cmd**. Keep the terminal open during monitoring. If the default browser does not open, use the address and token displayed in that terminal. Download the portable build from the Windows artifact on the corresponding successful GitHub Actions run.

On Windows, extract the project folder, install Node.js 24 or later, and double-click **Start EndpointRelay.cmd**. The launcher selects an available local port and opens the console in your browser. Leave its terminal open while monitoring. With a configured admin token, enter that token at sign-in.

Install Node.js 24 or later and run `npm start`. Open **http://127.0.0.1:3000** and enter the session token printed in the terminal. Set `ADMIN_TOKEN` to a secret of at least 24 characters if you need the same credential across restarts. The service listens on loopback. Set `PORT` to change the port.

1. Click **Simulate fail** three times on the Payments API demo to open an incident. A fourth failure keeps the same active incident.
2. Acknowledge the incident, then click **Simulate pass** twice to resolve it.
3. Review check history and 24-hour sampled availability. The hourly analytics show live and simulated traffic separately.
4. To add a live monitor, put authorized exact hostnames in the comma-separated `MONITOR_HOSTS` environment variable, launch the server, and register the endpoint in the console. The default allowed hostname is `example.com`. Click **Run check** or let the scheduler run it.

The SQLite database is stored in `data/`. Stop the server before backing up that directory. Availability is the percentage of samples that returned a success during the observed window.

## Architecture

The browser console calls a REST API. The Node HTTP layer serves the UI, verifies the local bearer token, and schedules checks. The HTTPS layer evaluates the configured allowlist, rejects private and reserved IPv4 destinations, pins the DNS result, applies timeouts, and treats only HTTP 2xx responses as successful. It uses GET and does not follow redirects. The SQLite layer records each check and updates the incident and monitor state in one transaction.

This is a single-process portfolio application for a trusted local operator. It uses Node's built-in HTTP and SQLite modules and browser JavaScript, with zero package dependencies. The initial repository contained only a README for an earlier implementation, so this version has its own database schema and workflow.

## API

Send `Authorization: Bearer <token>` with each API request.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/dashboard` | Monitor status, recent incidents, and hourly availability |
| POST | `/api/monitors` | JSON with name, URL, and optional interval in seconds |
| GET | `/api/monitors/:id/checks` | Latest 30 check results |
| POST | `/api/monitors/:id/run` | Run a live check |
| POST | `/api/monitors/:id/pass`, `/api/monitors/:id/fail` | Record a simulation result |
| POST | `/api/monitors/:id/pause`, `/api/monitors/:id/resume` | Control monitoring |
| POST | `/api/incidents/:id/acknowledge` | Acknowledge an active incident |

Run `npm test` for the unit and HTTP integration suite. The scheduled HTTPS integration test uses an injected probe so CI can verify the application flow without external traffic.

Run `npm ci` before `node scripts/browser-smoke.js`. The browser test uses Edge on Windows and Chrome on Linux. Set `CHROMIUM_PATH` to override the executable. Windows CI builds the portable ZIP and tests the extracted launcher with its bundled runtime. The test controls browser navigation so it can verify launch-token sign-in, incident deduplication, acknowledgement, recovery, history and manual sign-in.

MIT licensed.

## Console modules

Overview shows endpoint health and last check time. Monitors supports registration, interval and name changes, pause/resume, manual checks and history. Incidents lists the latest 100 incident records with status, acknowledgement and recovery times. Search by monitor name, incident number or status. Availability groups 24-hour samples by hour and source. Activity displays the latest 100 configuration and incident lifecycle events.

Monitor settings use authenticated `PATCH /api/monitors/:id` with `name` and `interval`. The authenticated `GET /api/activity` endpoint reads persisted events. SQLite records new events in the same transaction as each change. Existing installations retain monitor and incident records when upgraded. Activity recording starts when the updated service first opens the database.

## Windows release and reports

Download the portable ZIP from [GitHub Releases](https://github.com/Prasadpampana/endpoint-relay/releases). Extract it before starting the launcher. To upgrade an existing installation, stop its running server, back up the data directory, and copy that directory into the newly extracted app before first launch. The launcher uses the SQLite file in that directory.

The Monitors form displays the configured host allowlist. Under Availability, select Live HTTPS or Simulation to filter the hourly report. Export CSV downloads the filtered rows with UTC timestamps, sample counts and success percentages. Signing in keeps the dashboard available across refreshes in the same tab. Sign out clears the tab credential.

The Windows and Linux browser acceptance tests exercise registration and scheduling of a live HTTPS monitor separately from the simulated incident lifecycle. A live check can record a network failure if the destination is unreachable. Simulation provides reproducible failure, deduplication and recovery checks. CI publishes a Windows ZIP after both platform jobs succeed for a new package version.
