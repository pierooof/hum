import { PgBoss, fromPrisma } from 'pg-boss'
import type { CheckTrigger } from '../generated/prisma/client.ts'
import { config } from '../config.ts'
import { prisma, type Tx } from '../db.ts'
import { log } from '../log.ts'

const CHECK = 'check'
const CLEANUP = 'cleanup'

export interface CheckJob { monitorId: string; scheduledAt: string; trigger: CheckTrigger }

let boss: PgBoss | undefined

function started(): PgBoss {
  if (!boss) throw new Error('Queue not started')
  return boss
}

/** The web process only sends jobs; maintenance and cron belong to the worker. */
export async function startQueue(role: 'web' | 'worker'): Promise<void> {
  const worker = role === 'worker'
  const instance = new PgBoss({
    connectionString: config.DATABASE_URL,
    max: worker ? 5 : 2,
    supervise: worker,
    schedule: worker,
    useListenNotify: worker,
    // La web solo encola: sin refrescar la caché cada minuto, Railway puede dormirla (Serverless).
    queueCacheIntervalSeconds: worker ? 60 : 24 * 60 * 60,
    // Ni latido de instancia cada 30 s desde la web.
    registerInstance: worker,
    // Ni sondeo de migraciones en segundo plano cada minuto.
    bamIntervalSeconds: worker ? 60 : 24 * 60 * 60,
  })
  instance.on('error', (error) => log.error('Queue error', { error }))
  await instance.start()
  // exclusive + singletonKey: at most one queued or active check per monitor.
  await instance.createQueue(CHECK, {
    policy: 'exclusive',
    notify: true,
    expireInSeconds: 60,
    retryLimit: 1,
    retryDelay: 2,
    deleteAfterSeconds: 24 * 60 * 60,
  })
  await instance.createQueue(CLEANUP, { policy: 'exclusive', retryLimit: 3, retryBackoff: true, expireInSeconds: 15 * 60 })
  boss = instance
}

export async function stopQueue(): Promise<void> {
  await boss?.stop({ graceful: true, timeout: 35_000 })
  boss = undefined
}

/** Pass the transaction to enqueue atomically with other writes. Duplicates are ignored. Returns how many were queued. */
export async function enqueueChecks(jobs: CheckJob[], tx: Tx = prisma): Promise<number> {
  if (jobs.length === 0) return 0
  const ids = await started().insert(
    CHECK,
    jobs.map((job) => ({ data: job, singletonKey: job.monitorId })),
    { db: fromPrisma(tx), returnId: true },
  )
  return ids?.length ?? 0
}

export async function consume(handlers: { check(job: CheckJob): Promise<void>; cleanup(): Promise<void> }): Promise<void> {
  await started().work<CheckJob>(
    CHECK,
    { localConcurrency: config.WORKER_CONCURRENCY, batchSize: 1, pollingIntervalSeconds: 2, burstWhenBatchFull: true },
    async ([job]) => {
      if (job) await handlers.check(job.data)
    },
  )
  await started().work(CLEANUP, () => handlers.cleanup())
  await started().schedule(CLEANUP, '17 3 * * *')
}
