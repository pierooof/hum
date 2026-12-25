<div align="center">

<img src="apps/web/public/favicon.svg" width="64" alt="">

# Hum

**Uptime and response-time monitoring for websites and APIs, with incident history and public status pages.**

[![CI](https://github.com/pierooof/hum/actions/workflows/ci.yml/badge.svg)](https://github.com/pierooof/hum/actions/workflows/ci.yml)

[Live app](https://hum.pierooof.dev) · [How it works](#how-it-works) · [Quick start](#quick-start) · [Design document (Spanish)](docs/PROJECT_PLAN.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/monitors-dark.png">
  <img src="docs/screenshots/monitors-light.png" alt="Hum dashboard: a red plate reads “1 site is down”, with one string per monitor and the list of monitors below">
</picture>

</div>

Named after the sound machines make when they are running well. Every site is a string that hums while it answers: more waves mean a faster response, and a cut string is a site that is down.

## Features

- **HTTP and HTTPS checks** every 1 to 60 minutes, plus a "check now" button
- **Incidents** that open after two failures in a row and close after two successes, with the cause and duration
- **Uptime** for today, 7 and 30 days, showing how much of each period was really measured
- **Public status pages** with 90 days of history that never reveal the monitored addresses
- **English and Spanish**, light and dark themes, desktop and phone

## Screenshots

| Monitor detail | Public status page |
|---|---|
| ![Monitor detail with uptime for three periods, average response and recent checks](docs/screenshots/monitor.png) | ![Public status page with 90 days of history for each service](docs/screenshots/status-page.png) |

<details>
<summary>Incident history</summary>

![Incidents grouped by day, with cause, duration and resolution](docs/screenshots/incidents.png)

</details>

The screenshots use the demo data from `npm run seed`.

## How it works

```mermaid
flowchart LR
  U[Browser] -->|REST API| W[web<br/>Express]
  W <--> P[(PostgreSQL<br/>data and job queue)]
  K[worker<br/>scheduler and checks] <--> P
  K -->|SSRF guard| S[Monitored sites]
```

Two Node processes talk only through PostgreSQL. `web` serves the API and the interface, and never contacts the monitored sites. `worker` does that.

1. **Schedule.** Every 10 seconds the worker claims the monitors that are due and queues one job for each, in a single transaction.
2. **Check.** The request goes through the outbound guard and has one deadline for the whole redirect chain. The response body is never read or stored.
3. **Record.** The result, the hourly totals and the incident state change together. Repeating a job does not count it twice.
4. **Show.** The API builds uptime and charts from the stored results and hourly totals. Raw results are kept for 14 days by default, hourly totals for 13 months.

### Security

- **SSRF:** only public addresses on ports 80, 443, 8080 and 8443. The socket connects to the same addresses that were validated, which closes DNS rebinding, and every redirect is validated again.
- **Accounts:** passwords hashed with scrypt, session tokens stored only as hashes, `HttpOnly` cookies and an `Origin` check on every write.
- **Abuse:** quotas per user, per host and for the whole service, plus rate limits per IP address.

## Tech stack

| Area | Technologies |
|---|---|
| Web app | React 19, React Router 8, TanStack Query, Tailwind CSS 4, Recharts, Vite 8 |
| Server | Node.js 24, TypeScript, Express 5, Zod 4, Helmet |
| Data and jobs | PostgreSQL 17, Prisma 7, pg-boss (no Redis) |
| Quality | Vitest, Playwright, axe, GitHub Actions |
| Hosting | Docker, Railway, Cloudflare |

```
apps/web          React interface
apps/server       API, worker, database schema and tests
packages/shared   Validation schemas and types used by both
docs              Design document and screenshots
```

## Quick start

You need Node 22.22 or later and Docker.

```bash
git clone https://github.com/pierooof/hum.git
cd hum
cp .env.example .env
npm ci
npm run db:up
npm run build
npm run db:migrate
npm run seed        # optional: demo account with 90 days of invented history
```

Start each process in its own terminal and open <http://localhost:5180>:

```bash
npm run dev:web
npm run dev:worker
npm run dev:ui
```

The demo credentials are at the top of [seed-demo.ts](apps/server/scripts/seed-demo.ts). The seed only runs against a local database.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | required | PostgreSQL connection |
| `APP_ORIGIN` | `http://localhost:5180` | Public address of the app. Required in production |
| `PORT` | `3000` | Port for `web` |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `ALLOW_REGISTRATION` | `true` | Set to `false` to close sign-ups |
| `MAX_USERS` | `50` | Accounts allowed in the whole service |
| `DEMO_ENABLED` | `false` | Set to `true` to offer a public read-only demo on the sign-in page |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | none | Turn on Cloudflare Turnstile for sign-ups. Set both or neither, and limit the widget to your own domain |
| `WORKER_CONCURRENCY` | `20` | Checks running at the same time |
| `MAX_MONITORS_PER_USER` | `10` | Quota per account |
| `MAX_MONITORS_TOTAL` | `500` | Quota for the whole service |
| `RAW_RETENTION_DAYS` | `14` | Days that individual results are kept |
| `CHECKER_USER_AGENT` | `Hum/1.0` | How the checker identifies itself |

## Tests

```bash
npm run typecheck
npm test
npm run e2e
```

They need the PostgreSQL container, use separate databases and never check sites on the Internet. Playwright needs its browser once: `npx playwright install chromium-headless-shell`.

## Deployment

One Docker image runs both processes: `node src/web.ts` (default) and `node src/worker.ts`. Run `npx prisma migrate deploy` before each release.

Rate limits read the visitor's address from `X-Real-IP`, so the proxy in front of `web` must overwrite that header. They live in memory, so run a single `web` replica.

### Public demo

With `DEMO_ENABLED=true` on `web`, the sign-in page offers "View demo", which opens a two-hour session without a password. The server rejects every change made from it.

There is no seed to run. The first visit creates the demo user with invented history, and later visits rebuild that history once it is 10 minutes old. Only the demo user's rows are written, the worker never checks its monitors, and nothing runs without visitors. The demo counts as one account and six monitors in the service limits.

## Limitations

- No alerts yet: you have to open Hum to see an incident
- No email verification or password recovery
- Checks run from a single location

## License

[MIT](LICENSE)
