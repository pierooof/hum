import { runCheck, type CheckOutcome, type CheckTarget } from '../checker/check.ts'
import { prisma } from '../db.ts'
import type { Monitor } from '../generated/prisma/client.ts'
import { advance } from '../modules/incident-machine.ts'
import { lockMonitor } from '../modules/monitor-store.ts'
import type { CheckJob } from './queue.ts'

const HOUR_MS = 3_600_000

export async function processCheck(job: CheckJob, check: (target: CheckTarget) => Promise<CheckOutcome> = runCheck): Promise<void> {
  const monitor = await prisma.monitor.findUnique({ where: { id: job.monitorId } })
  if (!monitor?.enabled) return
  const outcome = await check({ url: monitor.url, method: monitor.method, timeoutMs: monitor.timeoutMs })
  await recordOutcome(job, monitor.configVersion, outcome, new Date())
}

/** Idempotent: running the same job twice leaves the same rows, counters and incidents. */
export async function recordOutcome(job: CheckJob, configVersion: number, outcome: CheckOutcome, checkedAt: Date): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const monitor = await lockMonitor(tx, job.monitorId)
    if (!monitor?.enabled || monitor.configVersion !== configVersion) return

    const { count } = await tx.checkResult.createMany({
      data: { monitorId: monitor.id, scheduledAt: new Date(job.scheduledAt), checkedAt, trigger: job.trigger, ...outcome },
      skipDuplicates: true,
    })
    if (count === 0) return

    const stale = monitor.lastCheckedAt !== null && checkedAt < monitor.lastCheckedAt
    const update: Partial<Monitor> = stale
      ? {}
      : { lastCheckedAt: checkedAt, lastLatencyMs: outcome.latencyMs, lastStatusCode: outcome.statusCode, lastError: outcome.error }

    // Manual checks and our own failures never touch uptime or incidents.
    if (job.trigger === 'SCHEDULED' && outcome.error !== 'INTERNAL') {
      const hourStart = new Date(Math.floor(checkedAt.getTime() / HOUR_MS) * HOUR_MS)
      const latency = outcome.ok ? outcome.latencyMs : null
      await tx.$executeRaw`
        INSERT INTO monitor_hourly_stat AS s
          (monitor_id, hour_start, up_count, down_count, latency_sum_ms, latency_min_ms, latency_max_ms)
        VALUES (${monitor.id}::uuid, ${hourStart}, ${outcome.ok ? 1 : 0}, ${outcome.ok ? 0 : 1},
                ${latency ?? 0}, ${latency}::int, ${latency}::int)
        ON CONFLICT (monitor_id, hour_start) DO UPDATE SET
          up_count = s.up_count + excluded.up_count,
          down_count = s.down_count + excluded.down_count,
          latency_sum_ms = s.latency_sum_ms + excluded.latency_sum_ms,
          latency_min_ms = LEAST(s.latency_min_ms, excluded.latency_min_ms),
          latency_max_ms = GREATEST(s.latency_max_ms, excluded.latency_max_ms)`

      if (!stale) {
        const { next, incident } = advance(monitor, outcome.ok, checkedAt)
        Object.assign(update, {
          state: next.state,
          stateSince: next.stateSince,
          consecutiveFailures: next.consecutiveFailures,
          consecutiveSuccesses: next.consecutiveSuccesses,
          streakStartedAt: next.streakStartedAt,
        })
        if (incident === 'open') {
          await tx.incident.create({
            data: { monitorId: monitor.id, startedAt: next.stateSince!, cause: outcome.error!, statusCode: outcome.statusCode },
          })
        } else if (incident === 'resolve') {
          await tx.incident.updateMany({
            where: { monitorId: monitor.id, resolvedAt: null },
            data: { resolvedAt: next.stateSince, resolution: 'RECOVERED' },
          })
        }
      }
    }
    await tx.monitor.update({ where: { id: monitor.id }, data: update })
  })
}
