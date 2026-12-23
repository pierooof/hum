import { config } from './config.ts'
import { prisma } from './db.ts'
import { cleanup } from './jobs/cleanup.ts'
import { processCheck } from './jobs/process-check.ts'
import { consume, startQueue, stopQueue } from './jobs/queue.ts'
import { startScheduler } from './jobs/scheduler.ts'
import { onShutdown } from './lifecycle.ts'
import { log } from './log.ts'

await startQueue('worker')
await consume({ check: (job) => processCheck(job), cleanup: () => cleanup() })
const stopScheduler = startScheduler()
log.info('Worker started', { concurrency: config.WORKER_CONCURRENCY })

onShutdown(async () => {
  await stopScheduler()
  await stopQueue()
  await prisma.$disconnect()
})
