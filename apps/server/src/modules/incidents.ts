import { Router } from 'express'
import { z } from 'zod'
import type { IncidentDto, Page } from '@statusly/shared'
import { prisma } from '../db.ts'
import { pageSize } from '../http/request.ts'
import { currentUser } from './auth.ts'

const querySchema = z.object({
  monitorId: z.uuid().optional(),
  status: z.enum(['open', 'resolved']).optional(),
  cursor: z.uuid().optional(),
  limit: pageSize,
})

export function incidentRoutes(): Router {
  const router = Router()

  router.get('/incidents', async (req, res) => {
    const query = querySchema.parse(req.query)
    const rows = await prisma.incident.findMany({
      where: {
        monitor: { userId: currentUser(res).id },
        ...(query.monitorId && { monitorId: query.monitorId }),
        ...(query.status && { resolvedAt: query.status === 'open' ? null : { not: null } }),
      },
      include: { monitor: { select: { name: true } } },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      ...(query.cursor && { cursor: { id: query.cursor }, skip: 1 }),
      take: query.limit + 1,
    })
    const items = rows.slice(0, query.limit)
    const page: Page<IncidentDto> = {
      items: items.map((row) => ({
        id: row.id,
        monitorId: row.monitorId,
        monitorName: row.monitor.name,
        startedAt: row.startedAt.toISOString(),
        resolvedAt: row.resolvedAt?.toISOString() ?? null,
        cause: row.cause,
        statusCode: row.statusCode,
        resolution: row.resolution,
      })),
      nextCursor: rows.length > query.limit ? items.at(-1)!.id : null,
    }
    res.json(page)
  })

  return router
}
