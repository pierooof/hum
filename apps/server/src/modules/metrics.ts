import type { BeatDto, MetricsDto, Range, UptimeDto } from '@statusly/shared'
import { prisma } from '../db.ts'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

const floorTo = (ms: number, unit: number) => Math.floor(ms / unit) * unit

/** Truncated, so 99.999 never reads as 100. Null without data. */
export function uptimePercent(up: number, down: number): number | null {
  const total = up + down
  return total === 0 ? null : Math.floor((up * 10_000) / total) / 100
}

export function windowStarts(now: number) {
  return {
    today: floorTo(now, DAY_MS), // UTC day
    '7d': floorTo(now, HOUR_MS) - 7 * DAY_MS,
    '30d': floorTo(now, HOUR_MS) - 30 * DAY_MS,
  }
}
type Window = keyof ReturnType<typeof windowStarts>
export type UptimeByWindow = Record<Window, UptimeDto>

export function coveragePercent(hoursWithData: number, start: number, createdAt: number, now: number): number {
  const from = Math.max(start, floorTo(createdAt, HOUR_MS))
  const hours = Math.max(1, Math.ceil((now - from) / HOUR_MS))
  return Math.min(100, Math.floor((hoursWithData * 100) / hours))
}

interface Totals { monitorId: string; period: Window; up: number; down: number; latency: number; hours: number }

export async function uptimeFor(monitors: { id: string; createdAt: Date }[], now = Date.now()): Promise<Map<string, UptimeByWindow>> {
  const starts = windowStarts(now)
  const rows = await prisma.$queryRaw<Totals[]>`
    SELECT s.monitor_id AS "monitorId", w.period,
           SUM(s.up_count)::float8 AS up, SUM(s.down_count)::float8 AS down,
           SUM(s.latency_sum_ms)::float8 AS latency, COUNT(*)::float8 AS hours
    FROM monitor_hourly_stat s
    JOIN (VALUES ('today', ${new Date(starts.today)}::timestamptz),
                 ('7d', ${new Date(starts['7d'])}::timestamptz),
                 ('30d', ${new Date(starts['30d'])}::timestamptz)) AS w(period, starts_at)
      ON s.hour_start >= w.starts_at
    WHERE s.monitor_id = ANY(${monitors.map((m) => m.id)}::uuid[])
    GROUP BY s.monitor_id, w.period`
  const found = new Map(rows.map((row) => [`${row.monitorId}:${row.period}`, row]))

  const summarise = (monitor: { id: string; createdAt: Date }, period: Window): UptimeDto => {
    const row = found.get(`${monitor.id}:${period}`)
    const { up = 0, down = 0, latency = 0, hours = 0 } = row ?? {}
    return {
      uptime: uptimePercent(up, down),
      coverage: coveragePercent(hours, starts[period], monitor.createdAt.getTime(), now),
      checks: up + down,
      avgLatencyMs: up > 0 ? Math.round(latency / up) : null,
    }
  }
  return new Map(
    monitors.map((m) => [m.id, { today: summarise(m, 'today'), '7d': summarise(m, '7d'), '30d': summarise(m, '30d') }]),
  )
}

/** Latest scheduled checks per monitor, oldest first. */
export async function recentBeats(monitorIds: string[], limit: number): Promise<Map<string, BeatDto[]>> {
  const rows = await prisma.$queryRaw<{ monitorId: string; checkedAt: Date; ok: boolean; latencyMs: number | null }[]>`
    SELECT m.id AS "monitorId", c.checked_at AS "checkedAt", c.ok, c.latency_ms AS "latencyMs"
    FROM unnest(${monitorIds}::uuid[]) AS m(id)
    CROSS JOIN LATERAL (
      SELECT checked_at, ok, latency_ms FROM check_result
      WHERE monitor_id = m.id AND trigger = 'SCHEDULED' AND error IS DISTINCT FROM 'INTERNAL'
      ORDER BY checked_at DESC LIMIT ${limit}
    ) c
    ORDER BY c.checked_at`
  const beats = new Map<string, BeatDto[]>(monitorIds.map((id) => [id, []]))
  for (const row of rows) beats.get(row.monitorId)?.push({ at: row.checkedAt.toISOString(), ok: row.ok, latencyMs: row.latencyMs })
  return beats
}

export async function metricsFor(monitorId: string, range: Range, now = Date.now()): Promise<MetricsDto> {
  if (range === '24h') {
    const where = { monitorId, trigger: 'SCHEDULED' as const, checkedAt: { gte: new Date(now - DAY_MS) } }
    const [checks, [p95]] = await Promise.all([
      prisma.checkResult.findMany({ where, orderBy: { checkedAt: 'asc' }, select: { checkedAt: true, ok: true, latencyMs: true, error: true } }),
      prisma.$queryRaw<{ value: number | null }[]>`
        SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) AS value FROM check_result
        WHERE monitor_id = ${monitorId}::uuid AND trigger = 'SCHEDULED' AND ok AND checked_at >= ${where.checkedAt.gte}`,
    ])
    return {
      range,
      p95LatencyMs: p95?.value == null ? null : Math.round(p95.value),
      points: checks
        .filter((check) => check.error !== 'INTERNAL')
        .map((c) => ({ at: c.checkedAt.toISOString(), latencyMs: c.ok ? c.latencyMs : null, up: c.ok ? 1 : 0, down: c.ok ? 0 : 1 })),
    }
  }
  const stats = await prisma.monitorHourlyStat.findMany({
    where: { monitorId, hourStart: { gte: new Date(windowStarts(now)[range]) } },
    orderBy: { hourStart: 'asc' },
  })
  return {
    range,
    p95LatencyMs: null,
    points: stats.map((s) => ({
      at: s.hourStart.toISOString(),
      latencyMs: s.upCount > 0 ? Math.round(Number(s.latencySumMs) / s.upCount) : null,
      up: s.upCount,
      down: s.downCount,
    })),
  }
}

/** One entry per UTC day, oldest first; days without data are null. */
export async function dailyUptime(monitorIds: string[], days: number, now = Date.now()) {
  const first = floorTo(now, DAY_MS) - (days - 1) * DAY_MS
  const rows = await prisma.$queryRaw<{ monitorId: string; day: string; up: number; down: number }[]>`
    SELECT monitor_id AS "monitorId", to_char(hour_start AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
           SUM(up_count)::float8 AS up, SUM(down_count)::float8 AS down
    FROM monitor_hourly_stat
    WHERE monitor_id = ANY(${monitorIds}::uuid[]) AND hour_start >= ${new Date(first)}
    GROUP BY 1, 2`
  const found = new Map(rows.map((row) => [`${row.monitorId}:${row.day}`, row]))
  return new Map(
    monitorIds.map((id) => {
      let up = 0
      let down = 0
      const list = Array.from({ length: days }, (_, index) => {
        const date = new Date(first + index * DAY_MS).toISOString().slice(0, 10)
        const row = found.get(`${id}:${date}`)
        up += row?.up ?? 0
        down += row?.down ?? 0
        return { date, uptime: uptimePercent(row?.up ?? 0, row?.down ?? 0) }
      })
      return [id, { uptime: uptimePercent(up, down), days: list }]
    }),
  )
}
