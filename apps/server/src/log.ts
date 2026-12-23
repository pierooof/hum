import { config } from './config.ts'

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 }
type Level = keyof typeof LEVELS

function write(level: Level, message: string, fields: Record<string, unknown> = {}) {
  if (LEVELS[level] < LEVELS[config.LOG_LEVEL]) return
  const { error, ...rest } = fields
  const detail = error instanceof Error ? { error: error.message, stack: error.stack } : error ? { error: String(error) } : {}
  console[level === 'error' ? 'error' : 'log'](JSON.stringify({ time: new Date().toISOString(), level, message, ...rest, ...detail }))
}

export const log = {
  debug: (message: string, fields?: Record<string, unknown>) => write('debug', message, fields),
  info: (message: string, fields?: Record<string, unknown>) => write('info', message, fields),
  warn: (message: string, fields?: Record<string, unknown>) => write('warn', message, fields),
  error: (message: string, fields?: Record<string, unknown>) => write('error', message, fields),
}
