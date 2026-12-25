import { config } from '../config.ts'
import { prisma, type Tx } from '../db.ts'
import type { CheckError, MonitorState, User } from '../generated/prisma/client.ts'
import { log } from '../log.ts'

// Neither value passes the sign-up and status page validation, so no visitor can own or log in to them.
const DEMO_EMAIL = 'demo'
export const DEMO_SLUG = 'live_demo'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const MAX_AGE_MS = 10 * MINUTE

export const isDemo = (user: User) => user.email === DEMO_EMAIL

/** `ago` counts from the start of the current hour. An outage without `lasts` is still open. */
interface Outage { ago: number; lasts?: number; cause: CheckError; statusCode?: number }
interface Sample { name: string; url: string; every: number; latency: number; age: number; enabled?: boolean; outages?: Outage[] }

const SAMPLES: Sample[] = [
  { name: 'Online store', url: 'https://shop.example.com/', every: 5, latency: 184, age: 90, outages: [{ ago: 41 * DAY, lasts: 38 * MINUTE, cause: 'HTTP_STATUS', statusCode: 502 }, { ago: 6 * DAY, lasts: 14 * MINUTE, cause: 'TIMEOUT' }] },
  { name: 'Payments API', url: 'https://api.example.com/health', every: 5, latency: 96, age: 90, outages: [{ ago: 19 * DAY, lasts: 2.2 * HOUR, cause: 'CONNECTION' }, { ago: 12 * MINUTE, cause: 'HTTP_STATUS', statusCode: 503 }] },
  { name: 'Documentation', url: 'https://docs.example.com/', every: 15, latency: 322, age: 64, outages: [{ ago: 5.2 * HOUR, lasts: 80 * MINUTE, cause: 'TLS' }] },
  { name: 'Marketing site', url: 'https://www.example.com/', every: 5, latency: 61, age: 90 },
  { name: 'Legacy admin', url: 'https://admin.example.net/login', every: 30, latency: 540, age: 48, enabled: false },
  { name: 'New microservice', url: 'https://jobs.example.org/', every: 5, latency: 0, age: 0 },
]

const floorTo = (ms: number, unit: number) => Math.floor(ms / unit) * unit

/** 0 to 1, always the same for one moment, so a rebuild moves the history forward without redrawing it. */
function noise(at: number, salt: number) {
  const value = Math.sin((at / MINUTE) * 12.9898 + salt * 78.233) * 43_758.5453
  return value - Math.floor(value)
}

/** Writes 90 days of invented history that ends now. Touches only this user, and keeps the ids of their monitors. */
export async function fillSampleData(tx: Tx, userId: string, slug: string, now: number): Promise<void> {
  const existing = await tx.monitor.findMany({ where: { userId } })
  const ids: string[] = []
  for (const [index, sample] of SAMPLES.entries()) {
    const enabled = sample.enabled ?? true
    const outages = (sample.outages ?? []).map((outage) => {
      const from = floorTo(now, HOUR) - outage.ago
      return { ...outage, from, to: outage.lasts === undefined ? Infinity : from + outage.lasts }
    })
    const step = sample.every * MINUTE
    // The extra minutes keep the list in a fixed order.
    const start = now - sample.age * DAY + index * MINUTE
    const end = floorTo(enabled ? now : now - 2 * DAY, step)
    const checks = []
    const hours = new Map<number, { up: number; down: number; sum: number; min: number; max: number }>()
    for (let at = end; at > start; at -= step) {
      const outage = outages.find(({ from, to }) => at >= from && at < to)
      const busy = 1 + 0.25 * Math.sin((at / DAY) * 2 * Math.PI)
      const latency = Math.round(sample.latency * busy * (0.85 + noise(at, index) * 0.3) * (noise(at, index + 10) > 0.985 ? 2.4 : 1))
      const hour = floorTo(at, HOUR)
      const stat = hours.get(hour) ?? { up: 0, down: 0, sum: 0, min: Infinity, max: 0 }
      if (outage) stat.down++
      else Object.assign(stat, { up: stat.up + 1, sum: stat.sum + latency, min: Math.min(stat.min, latency), max: Math.max(stat.max, latency) })
      hours.set(hour, stat)
      if (at > now - 2.5 * DAY) {
        const when = new Date(at)
        checks.push({ scheduledAt: when, checkedAt: when, trigger: 'SCHEDULED' as const, ok: !outage, statusCode: outage ? (outage.statusCode ?? null) : 200, latencyMs: outage && !outage.statusCode ? null : latency, error: outage?.cause ?? null })
      }
    }
    const current = outages.find(({ to }) => to === Infinity)
    const state: MonitorState = sample.age === 0 || !enabled ? 'PENDING' : current ? 'DOWN' : 'UP'
    const data = {
      userId,
      name: sample.name,
      url: sample.url,
      hostname: new URL(sample.url).hostname,
      intervalSeconds: sample.every * 60,
      timeoutMs: 10_000,
      enabled,
      state,
      stateSince: state === 'PENDING' ? null : new Date(current ? current.from : Math.max(start, ...outages.map(({ to }) => to))),
      createdAt: new Date(Math.min(start, now)),
      // Far ahead: the worker must not check these invented sites.
      nextCheckAt: new Date(now + 3650 * DAY),
      lastCheckedAt: checks[0]?.checkedAt ?? null,
      lastLatencyMs: checks[0]?.latencyMs ?? null,
      lastStatusCode: checks[0]?.statusCode ?? null,
      lastError: checks[0]?.error ?? null,
    }
    const id = existing.find((monitor) => monitor.url === sample.url)?.id
    const monitorId = (id ? await tx.monitor.update({ where: { id }, data }) : await tx.monitor.create({ data })).id
    ids.push(monitorId)
    await tx.checkResult.deleteMany({ where: { monitorId } })
    await tx.monitorHourlyStat.deleteMany({ where: { monitorId } })
    await tx.incident.deleteMany({ where: { monitorId } })
    await tx.checkResult.createMany({ data: checks.reverse().map((check) => ({ ...check, monitorId })) })
    await tx.monitorHourlyStat.createMany({
      data: [...hours].map(([hour, s]) => ({ monitorId, hourStart: new Date(hour), upCount: s.up, downCount: s.down, latencySumMs: s.sum, latencyMinMs: s.up ? s.min : null, latencyMaxMs: s.up ? s.max : null })),
    })
    await tx.incident.createMany({
      data: outages.map((o) => ({ monitorId, startedAt: new Date(o.from), resolvedAt: o === current ? null : new Date(o.to), cause: o.cause, statusCode: o.statusCode ?? null, resolution: o === current ? null : ('RECOVERED' as const) })),
    })
  }
  if ((await tx.statusPage.count({ where: { userId } })) > 0) return
  await tx.statusPage.create({
    data: {
      userId,
      slug,
      title: 'Example Store status',
      description: 'Store, payments and documentation. Demo data.',
      published: true,
      monitors: { create: [0, 1, 2].map((i) => ({ monitorId: ids[i]!, displayName: SAMPLES[i]!.name, position: i })) },
    },
  })
}

async function rebuild(): Promise<User> {
  const startedAt = Date.now()
  const user = await prisma.$transaction(
    async (tx) => {
      // Two web processes overlap for a moment during a deploy.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7341003)`
      // An empty hash matches no password.
      const demo = await tx.user.upsert({ where: { email: DEMO_EMAIL }, create: { email: DEMO_EMAIL, name: 'Demo', passwordHash: '' }, update: {} })
      await fillSampleData(tx, demo.id, DEMO_SLUG, startedAt)
      return demo
    },
    { maxWait: 10_000, timeout: 30_000 },
  )
  filledAt = startedAt
  log.info('Demo data rebuilt', { ms: Date.now() - startedAt })
  return user
}

let filledAt = 0
let filling: Promise<User> | undefined

/** The demo user, or null while the demo is off. Rebuilds old data on demand, so nothing runs without visitors. */
export async function freshDemo(): Promise<User | null> {
  if (!config.DEMO_ENABLED) return null
  const user = await prisma.user.findUnique({ where: { email: DEMO_EMAIL } })
  if (user && Date.now() - filledAt < MAX_AGE_MS) return user
  filling ??= rebuild().finally(() => {
    filling = undefined
  })
  return filling
}
