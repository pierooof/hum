import { config } from './config.ts'
import { prisma } from './db.ts'
import { createApp } from './http/app.ts'
import { startQueue, stopQueue } from './jobs/queue.ts'
import { onShutdown } from './lifecycle.ts'
import { log } from './log.ts'

await startQueue('web')
const server = createApp().listen(config.PORT, () => log.info('Web listening', { port: config.PORT }))

onShutdown(async () => {
  await new Promise((resolve) => {
    server.close(resolve)
    server.closeIdleConnections()
  })
  await stopQueue()
  await prisma.$disconnect()
})
