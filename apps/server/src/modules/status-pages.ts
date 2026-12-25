import { Router } from 'express'
import { statusPageSchema, type PublicStatusPageDto, type StatusPageDto } from '@hum/shared'
import { prisma, type Tx } from '../db.ts'
import { Prisma } from '../generated/prisma/client.ts'
import { ApiError, fieldError, notFound } from '../http/errors.ts'
import { idParam } from '../http/request.ts'
import { currentUser } from './auth.ts'
import { DEMO_SLUG, freshDemo } from './demo.ts'
import { dailyUptime } from './metrics.ts'

const MAX_PAGES = 3
const HISTORY_DAYS = 90
const DAY_MS = 86_400_000

const withMonitors = { monitors: { orderBy: { position: 'asc' } } } satisfies Prisma.StatusPageInclude
type PageWithMonitors = Prisma.StatusPageGetPayload<{ include: typeof withMonitors }>

const toDto = (page: PageWithMonitors): StatusPageDto => ({
  id: page.id,
  slug: page.slug,
  title: page.title,
  description: page.description ?? '',
  published: page.published,
  monitors: page.monitors.map(({ monitorId, displayName }) => ({ monitorId, displayName })),
})

type MonitorEntry = { monitorId: string; displayName: string }

async function assertOwned(tx: Tx, userId: string, monitors: MonitorEntry[]) {
  const owned = await tx.monitor.count({ where: { userId, id: { in: monitors.map((m) => m.monitorId) } } })
  if (owned !== monitors.length) throw fieldError('monitors', 'INVALID')
}

const positioned = (monitors: MonitorEntry[]) => monitors.map((monitor, position) => ({ ...monitor, position }))

const slugTaken = (error: unknown): never => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ApiError(409, 'SLUG_TAKEN', { slug: 'SLUG_TAKEN' })
  }
  throw error
}

export function statusPageRoutes(): Router {
  const router = Router()

  router.get('/status-pages', async (_req, res) => {
    const pages = await prisma.statusPage.findMany({
      where: { userId: currentUser(res).id },
      include: withMonitors,
      orderBy: { createdAt: 'asc' },
    })
    res.json(pages.map(toDto))
  })

  router.post('/status-pages', async (req, res) => {
    const { monitors, ...data } = statusPageSchema.parse(req.body)
    const userId = currentUser(res).id
    const page = await prisma
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "user" WHERE id = ${userId}::uuid FOR UPDATE`
        if ((await tx.statusPage.count({ where: { userId } })) >= MAX_PAGES) throw new ApiError(409, 'PAGE_LIMIT_REACHED')
        await assertOwned(tx, userId, monitors)
        return tx.statusPage.create({ data: { ...data, userId, monitors: { create: positioned(monitors) } }, include: withMonitors })
      })
      .catch(slugTaken)
    res.status(201).json(toDto(page))
  })

  router.get('/status-pages/:id', async (req, res) => {
    const page = await prisma.statusPage.findFirst({ where: { id: idParam(req), userId: currentUser(res).id }, include: withMonitors })
    if (!page) throw notFound()
    res.json(toDto(page))
  })

  // The editor always sends the whole page.
  router.put('/status-pages/:id', async (req, res) => {
    const { monitors, ...data } = statusPageSchema.parse(req.body)
    const id = idParam(req)
    const userId = currentUser(res).id
    const page = await prisma
      .$transaction(async (tx) => {
        const { count } = await tx.statusPage.updateMany({ where: { id, userId }, data })
        if (count === 0) throw notFound()
        await assertOwned(tx, userId, monitors)
        await tx.statusPageMonitor.deleteMany({ where: { statusPageId: id } })
        await tx.statusPageMonitor.createMany({ data: positioned(monitors).map((monitor) => ({ ...monitor, statusPageId: id })) })
        return tx.statusPage.findUniqueOrThrow({ where: { id }, include: withMonitors })
      })
      .catch(slugTaken)
    res.json(toDto(page))
  })

  router.delete('/status-pages/:id', async (req, res) => {
    const { count } = await prisma.statusPage.deleteMany({ where: { id: idParam(req), userId: currentUser(res).id } })
    if (count === 0) throw notFound()
    res.status(204).end()
  })

  return router
}

/** No session. Never returns URLs, hostnames, identifiers or account data. */
export function publicStatusRoutes(): Router {
  const router = Router()

  router.get('/public/status-pages/:slug', async (req, res) => {
    if (req.params.slug === DEMO_SLUG && !(await freshDemo())) throw notFound()
    const page = await prisma.statusPage.findFirst({
      where: { slug: req.params.slug, published: true },
      include: { monitors: { orderBy: { position: 'asc' }, include: { monitor: { select: { state: true, enabled: true } } } } },
    })
    if (!page) throw notFound()
    const ids = page.monitors.map((entry) => entry.monitorId)
    const names = new Map(page.monitors.map((entry) => [entry.monitorId, entry.displayName]))
    const [history, incidents] = await Promise.all([
      dailyUptime(ids, HISTORY_DAYS),
      prisma.incident.findMany({
        where: { monitorId: { in: ids }, startedAt: { gte: new Date(Date.now() - HISTORY_DAYS * DAY_MS) } },
        orderBy: { startedAt: 'desc' },
        take: 50,
      }),
    ])
    const body: PublicStatusPageDto = {
      title: page.title,
      description: page.description ?? '',
      updatedAt: new Date().toISOString(),
      monitors: page.monitors.map(({ monitorId, displayName, monitor }) => ({
        name: displayName,
        state: monitor.enabled ? monitor.state : 'PAUSED',
        uptime90d: history.get(monitorId)!.uptime,
        days: history.get(monitorId)!.days,
      })),
      incidents: incidents.map((incident) => ({
        monitorName: names.get(incident.monitorId)!,
        startedAt: incident.startedAt.toISOString(),
        resolvedAt: incident.resolvedAt?.toISOString() ?? null,
        cause: incident.cause,
      })),
    }
    res.set('Cache-Control', 'public, max-age=30').json(body)
  })

  return router
}
