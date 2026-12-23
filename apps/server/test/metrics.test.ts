import { afterAll, beforeEach, expect, it } from 'vitest'
import { prisma } from '../src/db.ts'
import { coveragePercent, dailyUptime, metricsFor, uptimeFor, uptimePercent } from '../src/modules/metrics.ts'
import { createMonitor, createUser, resetDatabase } from './helpers.ts'

const HOUR = 3_600_000
const now = Date.UTC(2026, 5, 15, 9, 30)
let monitorId: string
const createdAt = new Date(Date.UTC(2026, 0, 1))

beforeEach(async () => {
  await resetDatabase()
  monitorId = (await createMonitor((await createUser()).id, { createdAt })).id
})
afterAll(() => prisma.$disconnect())

const stat = (at: number, upCount: number, downCount: number, latency = 100) =>
  prisma.monitorHourlyStat.create({ data: { monitorId, hourStart: new Date(at), upCount, downCount, latencySumMs: upCount * latency } })
const uptime = async () => (await uptimeFor([{ id: monitorId, createdAt }], now)).get(monitorId)!

it('truncates instead of rounding up to 100', () => {
  expect(uptimePercent(99_999, 1)).toBe(99.99)
  expect(uptimePercent(10, 0)).toBe(100)
  expect(uptimePercent(0, 4)).toBe(0)
  expect(uptimePercent(0, 0)).toBeNull()
})

it('measures coverage from the creation of the monitor', () => {
  const start = now - 7 * 24 * HOUR
  expect(coveragePercent(2, start, now - 1.5 * HOUR, now)).toBe(100)
  expect(coveragePercent(84, start, 0, now)).toBe(50)
  expect(coveragePercent(0, start, now, now)).toBe(0)
})

it('returns null without data', async () => {
  expect((await uptime()).today).toEqual({ uptime: null, coverage: 0, checks: 0, avgLatencyMs: null })
})

it('separates the UTC day, 7 days and 30 days at their edges', async () => {
  await stat(Date.UTC(2026, 5, 15, 0), 9, 1, 200) // first hour of today
  await stat(Date.UTC(2026, 5, 14, 23), 0, 10) // last hour of yesterday
  await stat(Date.UTC(2026, 5, 8, 9), 10, 0) // first hour of the 7 day window
  await stat(Date.UTC(2026, 5, 8, 8), 0, 10) // just outside it
  await stat(Date.UTC(2026, 4, 16, 8), 0, 1000) // outside 30 days
  const result = await uptime()
  expect(result.today).toMatchObject({ uptime: 90, checks: 10, avgLatencyMs: 200 })
  expect(result['7d']).toMatchObject({ uptime: 63.33, checks: 30 })
  expect(result['30d']).toMatchObject({ uptime: 47.5, checks: 40 })
})

it('groups by UTC day and keeps empty days as null', async () => {
  await stat(Date.UTC(2026, 5, 15, 0), 1, 1)
  await stat(Date.UTC(2026, 5, 13, 23), 1, 0)
  expect((await dailyUptime([monitorId], 3, now)).get(monitorId)).toEqual({
    uptime: 66.66,
    days: [{ date: '2026-06-13', uptime: 100 }, { date: '2026-06-14', uptime: null }, { date: '2026-06-15', uptime: 50 }],
  })
})

it('builds the 24 hour series without internal errors', async () => {
  const base = { monitorId, trigger: 'SCHEDULED' as const }
  await prisma.checkResult.createMany({
    data: [
      { at: 25 * HOUR, ok: true, latencyMs: 9999 },
      { at: 3 * HOUR, ok: true, latencyMs: 100 },
      { at: 2 * HOUR, ok: false, latencyMs: 50, error: 'HTTP_STATUS' as const },
      { at: HOUR, ok: false, error: 'INTERNAL' as const },
    ].map(({ at, ...rest }) => ({ ...base, ...rest, scheduledAt: new Date(now - at), checkedAt: new Date(now - at) })),
  })
  const metrics = await metricsFor(monitorId, '24h', now)
  expect(metrics.p95LatencyMs).toBe(100)
  expect(metrics.points.map((p) => [p.latencyMs, p.up, p.down])).toEqual([[100, 1, 0], [null, 0, 1]])
})
