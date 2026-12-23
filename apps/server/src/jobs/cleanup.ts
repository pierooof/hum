import { config } from '../config.ts'
import { prisma } from '../db.ts'
import { log } from '../log.ts'

const DAY_MS = 86_400_000
const HOURLY_RETENTION_DAYS = 396 // 13 months

export async function cleanup(now = Date.now(), batch = 10_000): Promise<void> {
  const rawLimit = new Date(now - config.RAW_RETENTION_DAYS * DAY_MS)
  let checks = 0
  // Small batches keep locks and WAL short.
  for (let deleted = batch; deleted === batch; checks += deleted) {
    deleted = await prisma.$executeRaw`
      DELETE FROM check_result WHERE id IN (SELECT id FROM check_result WHERE checked_at < ${rawLimit} LIMIT ${batch})`
  }
  const stats = await prisma.monitorHourlyStat.deleteMany({
    where: { hourStart: { lt: new Date(now - HOURLY_RETENTION_DAYS * DAY_MS) } },
  })
  const sessions = await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date(now) } } })
  log.info('Cleanup finished', { checks, hourlyStats: stats.count, sessions: sessions.count })
}
