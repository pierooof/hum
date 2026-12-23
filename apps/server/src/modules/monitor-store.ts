import type { Tx } from '../db.ts'
import type { Monitor } from '../generated/prisma/client.ts'

/** Row lock that serialises edits, pauses and incoming results for one monitor. */
export async function lockMonitor(tx: Tx, id: string): Promise<Monitor | null> {
  await tx.$queryRaw`SELECT 1 FROM monitor WHERE id = ${id}::uuid FOR UPDATE`
  return tx.monitor.findUnique({ where: { id } })
}
