import { log } from './log.ts'

/** Runs the shutdown once on SIGTERM or SIGINT, then exits. */
export function onShutdown(close: () => Promise<void>): void {
  let closing = false
  const shutdown = async (signal: string) => {
    if (closing) return
    closing = true
    log.info('Shutting down', { signal })
    try {
      await close()
      process.exit(0)
    } catch (error) {
      log.error('Shutdown failed', { error })
      process.exit(1)
    }
  }
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
  process.on('SIGINT', () => void shutdown('SIGINT'))
}
