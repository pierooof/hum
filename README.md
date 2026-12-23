# Hum

Named after the sound machines make when they are running well. Live at [hum.pierooof.dev](https://hum.pierooof.dev).

Uptime and response-time monitoring for websites and APIs, with incident history and public status pages. English and Spanish.

![CI](https://github.com/pierooof/hum/actions/workflows/ci.yml/badge.svg)

- Checks HTTP and HTTPS addresses every 1 to 60 minutes
- Opens an incident after two failures in a row and closes it after two successes
- Uptime for today, 7 and 30 days, with how much of each period was really measured
- Public status pages that never reveal the monitored addresses
- An outbound guard that refuses private and reserved networks, redirects included (SSRF)

## How it works

```
React app ──> web (Express API) ──┐
                                  ├── PostgreSQL (data and pg-boss queue)
worker (scheduler, checks) ───────┘
```

Two Node processes that only talk through PostgreSQL. `web` never makes outbound requests. The full design, with the reasoning behind each decision, is in [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md) (Spanish).

## Run it locally

You need Node 22.22 or later and Docker.

```bash
cp .env.example .env
npm ci
npm run db:up
npm run build
npm run db:migrate
```

Then start each process in its own terminal and open http://localhost:5180

```bash
npm run dev:web
npm run dev:worker
npm run dev:ui
```

`npm run seed` adds a demo account with 90 days of invented history. The credentials are at the top of [seed-demo.ts](apps/server/scripts/seed-demo.ts).

## Tests

```bash
npm run typecheck
npm test
npm run e2e
```

They use separate databases in the same PostgreSQL container and never reach the Internet. Playwright needs its browser once: `npx playwright install chromium-headless-shell`.

## Production

One Docker image, two commands: `node src/web.ts` and `node src/worker.ts`. Run `npx prisma migrate deploy` before each release. The environment variables are listed in section 15 of the plan.
