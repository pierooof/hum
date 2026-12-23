/**
 * Fills a local database with a demo account and 90 days of invented history.
 * Usage: npm run seed. Log in with demo@statusly.test / demo-statusly-local
 */
import { config } from '../src/config.ts'
import { prisma } from '../src/db.ts'
import type { CheckError, MonitorState } from '../src/generated/prisma/client.ts'
import { hashPassword } from '../src/modules/auth.ts'

if (!['localhost', '127.0.0.1'].includes(new URL(config.DATABASE_URL).hostname)) {
  throw new Error('The demo seed only runs against a local database')
}

const EMAIL = 'demo@statusly.test'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const now = Date.now()

// Fixed seed, so every run draws the same history.
let seed = 7
const random = () => {
  seed = (seed * 16_807) % 2_147_483_647
  return seed / 2_147_483_647
}

interface Outage { ago: number; lasts: number; cause: CheckError; statusCode?: number }
interface Demo { name: string; url: string; every: number; latency: number; age: number; enabled?: boolean; outages?: Outage[] }

const demos: Demo[] = [
  { name: 'Online store', url: 'https://shop.example.com/', every: 5, latency: 184, age: 90, outages: [{ ago: 41 * DAY, lasts: 38 * MINUTE, cause: 'HTTP_STATUS', statusCode: 502 }, { ago: 6 * DAY, lasts: 14 * MINUTE, cause: 'TIMEOUT' }] },
  { name: 'Payments API', url: 'https://api.example.com/health', every: 1, latency: 96, age: 90, outages: [{ ago: 19 * DAY, lasts: 2.2 * HOUR, cause: 'CONNECTION' }, { ago: 12 * MINUTE, lasts: HOUR, cause: 'HTTP_STATUS', statusCode: 503 }] },
  { name: 'Documentation', url: 'https://docs.example.com/', every: 15, latency: 322, age: 64, outages: [{ ago: 5.2 * HOUR, lasts: 80 * MINUTE, cause: 'TLS' }] },
  { name: 'Marketing site', url: 'https://www.example.com/', every: 5, latency: 61, age: 90 },
  { name: 'Legacy admin', url: 'https://admin.example.net/login', every: 30, latency: 540, age: 48, enabled: false },
  { name: 'New microservice', url: 'https://jobs.example.org/', every: 5, latency: 0, age: 0 },
]

await prisma.user.deleteMany({ where: { email: EMAIL } })
const user = await prisma.user.create({ data: { email: EMAIL, name: 'Demo', passwordHash: await hashPassword('demo-statusly-local') } })

const ids: string[] = []
for (const demo of demos) {
  const enabled = demo.enabled ?? true
  const outages = demo.outages ?? []
  const failing = (at: number) => outages.find(({ ago, lasts }) => at >= now - ago && at < now - ago + lasts)
  const start = now - demo.age * DAY
  const end = enabled ? now : now - 2 * DAY
  const step = demo.every * MINUTE
  const checks = []
  const hours = new Map<number, { up: number; down: number; sum: number; min: number; max: number }>()
  for (let at = end; at > start && demo.age > 0; at -= step) {
    const outage = failing(at)
    const busy = 1 + 0.25 * Math.sin((at / DAY) * 2 * Math.PI)
    const latency = Math.round(demo.latency * busy * (0.85 + random() * 0.3) * (random() > 0.985 ? 2.4 : 1))
    const hour = Math.floor(at / HOUR) * HOUR
    const stat = hours.get(hour) ?? { up: 0, down: 0, sum: 0, min: Infinity, max: 0 }
    if (outage) stat.down++
    else Object.assign(stat, { up: stat.up + 1, sum: stat.sum + latency, min: Math.min(stat.min, latency), max: Math.max(stat.max, latency) })
    hours.set(hour, stat)
    if (at > now - 2.5 * DAY) {
      const when = new Date(at)
      checks.push({ scheduledAt: when, checkedAt: when, trigger: 'SCHEDULED' as const, ok: !outage, statusCode: outage ? (outage.statusCode ?? null) : 200, latencyMs: outage && !outage.statusCode ? null : latency, error: outage?.cause ?? null })
    }
  }
  const current = failing(now)
  const state: MonitorState = demo.age === 0 || !enabled ? 'PENDING' : current ? 'DOWN' : 'UP'
  const lastEnd = Math.max(start, ...outages.filter((o) => o !== current).map((o) => now - o.ago + o.lasts))
  const monitor = await prisma.monitor.create({
    data: {
      userId: user.id,
      name: demo.name,
      url: demo.url,
      hostname: new URL(demo.url).hostname,
      intervalSeconds: demo.every * 60,
      timeoutMs: 10_000,
      enabled,
      state,
      stateSince: state === 'PENDING' ? null : new Date(current ? now - current.ago : lastEnd),
      createdAt: new Date(start),
      // Far ahead: the worker must not check these invented sites.
      nextCheckAt: new Date(now + 3650 * DAY),
      lastCheckedAt: checks[0]?.checkedAt ?? null,
      lastLatencyMs: checks[0]?.latencyMs ?? null,
      lastStatusCode: checks[0]?.statusCode ?? null,
      lastError: checks[0]?.error ?? null,
    },
  })
  ids.push(monitor.id)
  await prisma.checkResult.createMany({ data: checks.reverse().map((check) => ({ ...check, monitorId: monitor.id })) })
  await prisma.monitorHourlyStat.createMany({
    data: [...hours].map(([hour, s]) => ({ monitorId: monitor.id, hourStart: new Date(hour), upCount: s.up, downCount: s.down, latencySumMs: s.sum, latencyMinMs: s.up ? s.min : null, latencyMaxMs: s.up ? s.max : null })),
  })
  await prisma.incident.createMany({
    data: outages.map((o) => ({ monitorId: monitor.id, startedAt: new Date(now - o.ago), resolvedAt: o === current ? null : new Date(now - o.ago + o.lasts), cause: o.cause, statusCode: o.statusCode ?? null, resolution: o === current ? null : ('RECOVERED' as const) })),
  })
}

await prisma.statusPage.deleteMany({ where: { slug: 'demo' } })
await prisma.statusPage.create({
  data: {
    userId: user.id,
    slug: 'demo',
    title: 'Example Store status',
    description: 'Store, payments and documentation. Demo data.',
    published: true,
    monitors: { create: [0, 1, 2].map((i) => ({ monitorId: ids[i]!, displayName: demos[i]!.name, position: i })) },
  },
})
await prisma.$disconnect()
console.log(`Demo data ready. Log in as ${EMAIL}`)
