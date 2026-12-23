import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckOutcome } from '../src/checker/check.ts'
import { prisma } from '../src/db.ts'
import { cleanup } from '../src/jobs/cleanup.ts'
import { processCheck, recordOutcome } from '../src/jobs/process-check.ts'
import { consume, enqueueChecks, startQueue, stopQueue, type CheckJob } from '../src/jobs/queue.ts'
import { tick } from '../src/jobs/scheduler.ts'
import { createMonitor, createUser, resetDatabase } from './helpers.ts'

const up: CheckOutcome = { ok: true, statusCode: 200, latencyMs: 100, error: null }
const down: CheckOutcome = { ok: false, statusCode: 503, latencyMs: 80, error: 'HTTP_STATUS' }
const internal: CheckOutcome = { ok: false, statusCode: null, latencyMs: null, error: 'INTERNAL' }
const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 10, n))

const queued = () =>
  prisma.$queryRaw<{ id: string; data: CheckJob }[]>`SELECT id, data FROM pgboss.job WHERE name = 'check' AND state = 'created'`

let userId: string
beforeAll(() => startQueue('worker'))
afterAll(async () => {
  await stopQueue()
  await prisma.$disconnect()
})
beforeEach(async () => {
  await resetDatabase()
  await prisma.$executeRaw`DELETE FROM pgboss.job`
  userId = (await createUser()).id
})

describe('scheduler', () => {
  it('enqueues only enabled monitors that are due and moves them forward', async () => {
    const due = await createMonitor(userId)
    await createMonitor(userId, { enabled: false })
    await createMonitor(userId, { nextCheckAt: new Date(Date.now() + 60_000) })
    const now = new Date(Date.now() + 1000)
    expect(await tick(now)).toBe(1)
    expect((await queued()).map((job) => job.data.monitorId)).toEqual([due.id])
    const after = await prisma.monitor.findUniqueOrThrow({ where: { id: due.id } })
    expect(after.nextCheckAt.getTime()).toBe(now.getTime() + 60_000)
    expect((await prisma.workerHeartbeat.findUniqueOrThrow({ where: { id: 1 } })).lastTickAt).toEqual(now)
  })

  it('never schedules a monitor twice from parallel ticks', async () => {
    for (let i = 0; i < 20; i++) await createMonitor(userId)
    const now = new Date(Date.now() + 1000)
    const claimed = await Promise.all([tick(now), tick(now), tick(now)])
    expect(claimed.reduce((a, b) => a + b)).toBe(20)
    expect(await queued()).toHaveLength(20)
  })

  it('does not pile up jobs behind a slow worker', async () => {
    await createMonitor(userId)
    await tick(new Date(Date.now() + 1000))
    await tick(new Date(Date.now() + 120_000))
    expect(await queued()).toHaveLength(1)
  })

  it('enqueues nothing when the transaction rolls back', async () => {
    const monitor = await createMonitor(userId)
    await expect(
      prisma.$transaction(async (tx) => {
        await enqueueChecks([{ monitorId: monitor.id, scheduledAt: new Date().toISOString(), trigger: 'SCHEDULED' }], tx)
        throw new Error('rollback')
      }),
    ).rejects.toThrow('rollback')
    expect(await queued()).toHaveLength(0)
  })
})

describe('recording results', () => {
  const run = async (monitorId: string, outcomes: CheckOutcome[], trigger: CheckJob['trigger'] = 'SCHEDULED', offset = 0) => {
    for (const [i, outcome] of outcomes.entries()) {
      const at = minute(offset + i)
      await recordOutcome({ monitorId, scheduledAt: at.toISOString(), trigger }, 1, outcome, at)
    }
  }

  it('is idempotent', async () => {
    const monitor = await createMonitor(userId)
    for (let i = 0; i < 3; i++) await run(monitor.id, [down, down])
    expect(await prisma.checkResult.count()).toBe(2)
    expect(await prisma.incident.count()).toBe(1)
    expect(await prisma.monitorHourlyStat.findFirst()).toMatchObject({ upCount: 0, downCount: 2 })
  })

  it('aggregates latency from successes only', async () => {
    const monitor = await createMonitor(userId)
    await run(monitor.id, [up, down, { ...up, latencyMs: 300 }])
    expect(await prisma.monitorHourlyStat.findFirst()).toMatchObject({ upCount: 2, downCount: 1, latencySumMs: 400n, latencyMinMs: 100, latencyMaxMs: 300 })
  })

  it('opens and resolves one incident', async () => {
    const monitor = await createMonitor(userId)
    await run(monitor.id, [up, down, down, down, up, up])
    expect(await prisma.incident.findMany()).toMatchObject([
      { startedAt: minute(1), resolvedAt: minute(4), cause: 'HTTP_STATUS', statusCode: 503, resolution: 'RECOVERED' },
    ])
    expect(await prisma.monitor.findFirst()).toMatchObject({ state: 'UP', stateSince: minute(4) })
  })

  it('the database itself forbids two open incidents', async () => {
    const monitor = await createMonitor(userId)
    const open = () => prisma.incident.create({ data: { monitorId: monitor.id, startedAt: minute(0), cause: 'DNS' } })
    await open()
    await expect(open()).rejects.toThrow()
  })

  it('keeps manual checks and internal errors out of uptime and incidents', async () => {
    const monitor = await createMonitor(userId)
    await run(monitor.id, [down, down, down], 'MANUAL')
    await run(monitor.id, [internal, internal, internal], 'SCHEDULED', 10)
    expect(await prisma.checkResult.count()).toBe(6)
    expect(await prisma.monitorHourlyStat.count()).toBe(0)
    expect(await prisma.incident.count()).toBe(0)
  })

  it('stores a late result without changing the current state', async () => {
    const monitor = await createMonitor(userId, { state: 'UP', lastCheckedAt: minute(30) })
    await run(monitor.id, [down, down])
    expect(await prisma.checkResult.count()).toBe(2)
    expect(await prisma.monitor.findFirst()).toMatchObject({ state: 'UP', lastCheckedAt: minute(30) })
  })

  it('drops results for paused, reconfigured or deleted monitors', async () => {
    const paused = await createMonitor(userId, { enabled: false })
    const edited = await createMonitor(userId, { configVersion: 2 })
    await run(paused.id, [down])
    await run(edited.id, [down])
    await run(crypto.randomUUID(), [down])
    expect(await prisma.checkResult.count()).toBe(0)
  })

  it('does not check paused or deleted monitors', async () => {
    const paused = await createMonitor(userId, { enabled: false })
    const check = vi.fn(async () => up)
    for (const monitorId of [paused.id, crypto.randomUUID()]) {
      await processCheck({ monitorId, scheduledAt: minute(0).toISOString(), trigger: 'SCHEDULED' }, check)
    }
    expect(check).not.toHaveBeenCalled()
  })
})

it('cleans up expired data in batches', async () => {
  const monitor = await createMonitor(userId)
  const now = Date.UTC(2026, 5, 1)
  const day = 86_400_000
  const row = (daysAgo: number, i: number) => {
    const at = new Date(now - daysAgo * day + i)
    return { monitorId: monitor.id, scheduledAt: at, checkedAt: at, trigger: 'SCHEDULED' as const, ok: true }
  }
  await prisma.checkResult.createMany({ data: [...Array.from({ length: 5 }, (_, i) => row(15, i)), row(13, 0)] })
  await prisma.monitorHourlyStat.createMany({ data: [400, 390].map((d) => ({ monitorId: monitor.id, hourStart: new Date(now - d * day) })) })
  await cleanup(now, 2)
  expect(await prisma.checkResult.count()).toBe(1)
  expect(await prisma.monitorHourlyStat.count()).toBe(1)
})

it('runs a scheduled check through the real queue', async () => {
  const monitor = await createMonitor(userId)
  await consume({ check: (job) => processCheck(job, async () => up), cleanup: async () => {} })
  await tick(new Date(Date.now() + 1000))
  await vi.waitFor(async () => expect(await prisma.checkResult.count({ where: { monitorId: monitor.id } })).toBe(1), { timeout: 8000, interval: 100 })
  expect(await prisma.monitor.findFirst()).toMatchObject({ state: 'UP', lastStatusCode: 200 })
}, 10_000)
