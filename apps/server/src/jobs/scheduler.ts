import { prisma } from '../db.ts'
import { log } from '../log.ts'
import { enqueueChecks } from './queue.ts'

const TICK_MS = 10_000
const BATCH = 200

/** Claims due monitors and enqueues their checks in one transaction. Safe with several workers. */
export async function tick(now = new Date()): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const due = await tx.$queryRaw<{ id: string; lagMs: number }[]>`
      SELECT id, (EXTRACT(EPOCH FROM (${now}::timestamptz - next_check_at)) * 1000)::float8 AS "lagMs"
      FROM monitor
      WHERE enabled AND next_check_at <= ${now}
      ORDER BY next_check_at
      LIMIT ${BATCH}
      FOR UPDATE SKIP LOCKED`
    if (due.length > 0) {
      const ids = due.map((monitor) => monitor.id)
      // Missed runs are not replayed: one check now, then back to the normal cadence.
      await tx.$executeRaw`
        UPDATE monitor SET next_check_at = ${now}::timestamptz + interval_seconds * interval '1 second'
        WHERE id = ANY(${ids}::uuid[])`
      await enqueueChecks(ids.map((monitorId) => ({ monitorId, scheduledAt: now.toISOString(), trigger: 'SCHEDULED' })), tx)
      log.debug('Checks scheduled', { count: due.length, maxLagMs: Math.round(due[0]!.lagMs) })
    }
    await tx.workerHeartbeat.upsert({ where: { id: 1 }, create: { id: 1, lastTickAt: now }, update: { lastTickAt: now } })
    return due.length
  })
}

/** Ticks never overlap. A full batch triggers the next one immediately. */
export function startScheduler(): () => Promise<void> {
  let stopped = false
  let timer: NodeJS.Timeout | undefined
  let running = Promise.resolve()

  const loop = async () => {
    let claimed = 0
    try {
      claimed = await tick()
    } catch (error) {
      log.error('Scheduler tick failed', { error })
    }
    if (!stopped) timer = setTimeout(run, claimed === BATCH ? 0 : TICK_MS)
  }
  const run = () => {
    running = loop()
  }
  run()

  return async () => {
    stopped = true
    clearTimeout(timer)
    await running
  }
}
