import { Router } from 'express'
import { z } from 'zod'
import { createMonitorSchema, RANGES, updateMonitorSchema, type CheckDto, type MonitorDto, type MonitorSummaryDto, type Page } from '@statusly/shared'
import { assertUrlAllowed, bareHostname, BlockedTargetError } from '../checker/guard.ts'
import { config } from '../config.ts'
import { prisma, type Tx } from '../db.ts'
import type { Monitor, Prisma } from '../generated/prisma/client.ts'
import { ApiError, fieldError, notFound } from '../http/errors.ts'
import { idParam, pageSize } from '../http/request.ts'
import { enqueueChecks } from '../jobs/queue.ts'
import { currentUser } from './auth.ts'
import { metricsFor, recentBeats, uptimeFor } from './metrics.ts'
import { lockMonitor } from './monitor-store.ts'

const MAX_PER_HOST = 3
const MANUAL_COOLDOWN_MS = 30_000
// Enough to fill the strip on the widest layout.
const BEATS = 60
const DETAIL_BEATS = 120

const toDto = (m: Monitor): MonitorDto => ({
  id: m.id,
  name: m.name,
  url: m.url,
  method: m.method,
  intervalSeconds: m.intervalSeconds,
  timeoutSeconds: m.timeoutMs / 1000,
  enabled: m.enabled,
  state: m.enabled ? m.state : 'PAUSED',
  stateSince: m.stateSince?.toISOString() ?? null,
  lastCheckedAt: m.lastCheckedAt?.toISOString() ?? null,
  lastLatencyMs: m.lastLatencyMs,
  lastStatusCode: m.lastStatusCode,
  lastError: m.lastError,
  createdAt: m.createdAt.toISOString(),
})

async function summarise(monitors: Monitor[], beatCount = BEATS): Promise<MonitorSummaryDto[]> {
  const ids = monitors.map((monitor) => monitor.id)
  const [uptime, beats] = await Promise.all([uptimeFor(monitors), recentBeats(ids, beatCount)])
  return monitors.map((m) => ({ ...toDto(m), uptime: uptime.get(m.id)!, beats: beats.get(m.id)! }))
}

/** Early feedback for the form. The worker repeats this and also checks DNS on every request. */
function parseTarget(value: string): { url: string; hostname: string } {
  const text = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`
  if (!URL.canParse(text)) throw fieldError('url', 'INVALID_URL')
  const url = new URL(text)
  try {
    assertUrlAllowed(url)
  } catch (error) {
    if (error instanceof BlockedTargetError) throw fieldError('url', 'URL_NOT_ALLOWED')
    throw error
  }
  url.hash = ''
  return { url: url.href, hostname: bareHostname(url) }
}

/** Serialises quota checks so parallel requests cannot exceed them. */
async function lockQuotas(tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(7341001)`
}

async function assertHostQuota(tx: Tx, userId: string, hostname: string, exceptId?: string) {
  const count = await tx.monitor.count({ where: { userId, hostname, ...(exceptId && { id: { not: exceptId } }) } })
  if (count >= MAX_PER_HOST) throw fieldError('url', 'HOST_LIMIT_REACHED')
}

export async function ownMonitor(userId: string, id: string): Promise<Monitor> {
  const monitor = await prisma.monitor.findFirst({ where: { id, userId } })
  if (!monitor) throw notFound()
  return monitor
}

export function monitorRoutes(): Router {
  const router = Router()

  router.get('/monitors', async (_req, res) => {
    const monitors = await prisma.monitor.findMany({ where: { userId: currentUser(res).id }, orderBy: { createdAt: 'asc' } })
    res.json(await summarise(monitors))
  })

  router.post('/monitors', async (req, res) => {
    const input = createMonitorSchema.parse(req.body)
    const target = parseTarget(input.url)
    const userId = currentUser(res).id
    const monitor = await prisma.$transaction(async (tx) => {
      await lockQuotas(tx)
      if ((await tx.monitor.count({ where: { userId } })) >= config.MAX_MONITORS_PER_USER) throw new ApiError(409, 'MONITOR_LIMIT_REACHED')
      if ((await tx.monitor.count()) >= config.MAX_MONITORS_TOTAL) throw new ApiError(409, 'SERVICE_FULL')
      await assertHostQuota(tx, userId, target.hostname)
      return tx.monitor.create({
        data: {
          userId,
          name: input.name,
          ...target,
          method: input.method,
          intervalSeconds: input.intervalSeconds,
          timeoutMs: input.timeoutSeconds * 1000,
          // Small jitter spreads monitors created together.
          nextCheckAt: new Date(Date.now() + Math.random() * 5000),
        },
      })
    })
    res.status(201).json(toDto(monitor))
  })

  router.get('/monitors/:id', async (req, res) => {
    const [summary] = await summarise([await ownMonitor(currentUser(res).id, idParam(req))], DETAIL_BEATS)
    res.json(summary)
  })

  router.patch('/monitors/:id', async (req, res) => {
    const input = updateMonitorSchema.parse(req.body)
    const target = input.url === undefined ? undefined : parseTarget(input.url)
    const userId = currentUser(res).id
    const id = (await ownMonitor(userId, idParam(req))).id

    const updated = await prisma.$transaction(async (tx) => {
      if (target) await lockQuotas(tx)
      const monitor = await lockMonitor(tx, id)
      if (!monitor) throw notFound()
      if (target && target.hostname !== monitor.hostname) await assertHostQuota(tx, userId, target.hostname, id)

      const retargeted =
        (target !== undefined && target.url !== monitor.url) || (input.method !== undefined && input.method !== monitor.method)
      const toggled = input.enabled !== undefined && input.enabled !== monitor.enabled
      const pausing = toggled && !input.enabled
      const data: Prisma.MonitorUpdateInput = {
        ...(input.name !== undefined && { name: input.name }),
        ...target,
        ...(input.method !== undefined && { method: input.method }),
        ...(input.intervalSeconds !== undefined && { intervalSeconds: input.intervalSeconds }),
        ...(input.timeoutSeconds !== undefined && { timeoutMs: input.timeoutSeconds * 1000 }),
        ...(input.enabled !== undefined && { enabled: input.enabled }),
      }
      if (retargeted || toggled) {
        Object.assign(data, {
          state: 'PENDING',
          stateSince: null,
          consecutiveFailures: 0,
          consecutiveSuccesses: 0,
          streakStartedAt: null,
          // Results already in flight belong to the previous configuration.
          configVersion: { increment: 1 },
        })
        await tx.incident.updateMany({
          where: { monitorId: id, resolvedAt: null },
          data: { resolvedAt: new Date(), resolution: pausing ? 'PAUSED' : 'CONFIG_CHANGED' },
        })
      }
      if (retargeted) Object.assign(data, { lastCheckedAt: null, lastLatencyMs: null, lastStatusCode: null, lastError: null })
      const rescheduled = input.intervalSeconds !== undefined && input.intervalSeconds !== monitor.intervalSeconds
      if (retargeted || toggled || rescheduled) data.nextCheckAt = new Date()
      return tx.monitor.update({ where: { id }, data })
    })
    res.json(toDto(updated))
  })

  router.delete('/monitors/:id', async (req, res) => {
    const { count } = await prisma.monitor.deleteMany({ where: { id: idParam(req), userId: currentUser(res).id } })
    if (count === 0) throw notFound()
    res.status(204).end()
  })

  router.post('/monitors/:id/checks', async (req, res) => {
    const monitor = await ownMonitor(currentUser(res).id, idParam(req))
    if (!monitor.enabled) throw new ApiError(409, 'MONITOR_PAUSED')
    const now = new Date()
    const recent = await prisma.checkResult.count({
      where: { monitorId: monitor.id, trigger: 'MANUAL', checkedAt: { gt: new Date(now.getTime() - MANUAL_COOLDOWN_MS) } },
    })
    if (recent > 0) throw new ApiError(429, 'CHECK_COOLDOWN')
    const queued = await enqueueChecks([{ monitorId: monitor.id, scheduledAt: now.toISOString(), trigger: 'MANUAL' }])
    if (queued === 0) throw new ApiError(409, 'CHECK_IN_PROGRESS')
    res.status(202).json({ status: 'queued' })
  })

  router.get('/monitors/:id/checks', async (req, res) => {
    const query = z.object({ cursor: z.coerce.bigint().optional(), limit: pageSize }).parse(req.query)
    const monitor = await ownMonitor(currentUser(res).id, idParam(req))
    const rows = await prisma.checkResult.findMany({
      where: { monitorId: monitor.id, ...(query.cursor !== undefined && { id: { lt: query.cursor } }) },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    })
    const items = rows.slice(0, query.limit)
    const page: Page<CheckDto> = {
      items: items.map((row) => ({
        id: row.id.toString(),
        at: row.checkedAt.toISOString(),
        trigger: row.trigger,
        ok: row.ok,
        statusCode: row.statusCode,
        latencyMs: row.latencyMs,
        error: row.error,
      })),
      nextCursor: rows.length > query.limit ? items.at(-1)!.id.toString() : null,
    }
    res.json(page)
  })

  router.get('/monitors/:id/metrics', async (req, res) => {
    const { range } = z.object({ range: z.enum(RANGES).default('24h') }).parse(req.query)
    const monitor = await ownMonitor(currentUser(res).id, idParam(req))
    res.json(await metricsFor(monitor.id, range))
  })

  return router
}
