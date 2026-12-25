/**
 * Whole product in one process for Playwright: real API, queue, scheduler and checker.
 * Only differences: http://target.test resolves to a local server, and checks run every half second, except for the demo user's invented sites.
 * Never part of the production image (see .dockerignore).
 */
import { execFileSync } from 'node:child_process'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { runCheck, type CheckDeps } from '../src/checker/check.ts'
import { isPublicAddress } from '../src/checker/guard.ts'
import { config } from '../src/config.ts'
import { prisma } from '../src/db.ts'
import { createApp } from '../src/http/app.ts'
import { processCheck } from '../src/jobs/process-check.ts'
import { consume, startQueue } from '../src/jobs/queue.ts'
import { tick } from '../src/jobs/scheduler.ts'

if (!new URL(config.DATABASE_URL).pathname.endsWith('_test')) throw new Error('E2E needs a database whose name ends in _test')
execFileSync('npx', ['prisma', 'migrate', 'deploy'], { stdio: 'pipe' })

// Paths act as switches: POST /shop?503 makes GET /shop answer 503 from then on.
const statuses = new Map<string, number>()
const target = http
  .createServer((req, res) => {
    const url = new URL(req.url!, 'http://target.test')
    if (req.method === 'POST') statuses.set(url.pathname, Number(url.search.slice(1)))
    res.writeHead(req.method === 'POST' ? 204 : (statuses.get(url.pathname) ?? 200)).end()
  })
  .listen(3401, '127.0.0.1')
await new Promise((resolve) => target.once('listening', resolve))

const deps: CheckDeps = {
  policy: { allowPort: () => true, allowAddress: (address) => address === '127.0.0.1' || isPublicAddress(address) },
  resolve: async (hostname) => (hostname === 'target.test' ? ['127.0.0.1'] : []),
}
await startQueue('worker')
await consume({
  check: (job) =>
    processCheck(job, (input) => {
      const url = new URL(input.url)
      url.port = String((target.address() as AddressInfo).port)
      return runCheck({ ...input, url: url.href }, deps)
    }),
  cleanup: async () => {},
})

const loop = async () => {
  await prisma.monitor.updateMany({ where: { enabled: true, user: { email: { contains: '@' } } }, data: { nextCheckAt: new Date() } })
  await tick(new Date(Date.now() + 1))
  setTimeout(loop, 500)
}
await loop()
createApp({ rateLimits: false }).listen(config.PORT)
