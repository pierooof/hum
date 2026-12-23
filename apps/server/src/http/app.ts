import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import express, { type Express, type RequestHandler } from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import helmet from 'helmet'
import type { SystemStatusDto } from '@hum/shared'
import { config } from '../config.ts'
import { prisma } from '../db.ts'
import { log } from '../log.ts'
import { authRoutes, requireUser } from '../modules/auth.ts'
import { incidentRoutes } from '../modules/incidents.ts'
import { monitorRoutes } from '../modules/monitors.ts'
import { publicStatusRoutes, statusPageRoutes } from '../modules/status-pages.ts'
import { ApiError, errorHandler, notFound } from './errors.ts'

const WEB_DIST = fileURLToPath(new URL('../../../web/dist', import.meta.url))
const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com'
const WORKER_STALE_MS = 60_000

const requestContext: RequestHandler = (req, res, next) => {
  const requestId = randomUUID()
  const startedAt = performance.now()
  res.locals.requestId = requestId
  res.set('X-Request-Id', requestId)
  res.on('finish', () =>
    log.debug('Request', { requestId, method: req.method, path: req.path, status: res.statusCode, ms: Math.round(performance.now() - startedAt) }),
  )
  next()
}

/** CSRF defence, on top of SameSite=Lax cookies. */
const sameOrigin: RequestHandler = (req, _res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next()
  if (req.headers.origin !== config.APP_ORIGIN) throw new ApiError(403, 'FORBIDDEN_ORIGIN')
  next()
}

/** shortcut: limits live in memory, so move them to a shared store before running more than one web replica. */
const limiter = (limit: number, windowMs: number): RequestHandler =>
  rateLimit({
    limit,
    windowMs,
    // Railway overwrites X-Real-IP with the visitor's address, also behind Cloudflare. Its X-Forwarded-For only names proxies there.
    keyGenerator: (req) => ipKeyGenerator(req.get('x-real-ip') ?? req.ip ?? ''),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMITED')),
  })

const unlimited: RequestHandler = (_req, _res, next) => next()

export function createApp({ rateLimits = true } = {}): Express {
  const app = express()
  app.disable('x-powered-by')
  const https = config.APP_ORIGIN.startsWith('https:')
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          upgradeInsecureRequests: https ? [] : null,
          ...(config.TURNSTILE_SITE_KEY && { scriptSrc: ["'self'", TURNSTILE_ORIGIN], frameSrc: [TURNSTILE_ORIGIN] }),
        },
      },
      strictTransportSecurity: https,
    }),
  )
  app.use(requestContext)

  app.get('/health/live', (_req, res) => {
    res.json({ status: 'ok' })
  })
  app.get('/health/ready', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`
      res.json({ status: 'ok' })
    } catch {
      res.status(503).json({ status: 'unavailable' })
    }
  })

  const api = express.Router()
  api.use(rateLimits ? limiter(120, 60_000) : unlimited)
  api.use(sameOrigin)
  api.use(express.json({ limit: '32kb' }))
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  api.use(publicStatusRoutes())
  api.use(authRoutes(rateLimits ? limiter(10, 15 * 60_000) : unlimited))
  api.use(requireUser)
  api.use(monitorRoutes())
  api.use(incidentRoutes())
  api.use(statusPageRoutes())
  api.get('/system/status', async (_req, res) => {
    const heartbeat = await prisma.workerHeartbeat.findUnique({ where: { id: 1 } })
    const body: SystemStatusDto = {
      workerHealthy: heartbeat !== null && Date.now() - heartbeat.lastTickAt.getTime() < WORKER_STALE_MS,
      lastTickAt: heartbeat?.lastTickAt.toISOString() ?? null,
    }
    res.json(body)
  })
  api.use(() => {
    throw notFound()
  })
  app.use('/api/v1', api)

  if (existsSync(WEB_DIST)) {
    app.use('/assets', express.static(join(WEB_DIST, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }))
    app.use(express.static(WEB_DIST, { index: false }))
    app.get('/{*path}', (_req, res) => {
      res.set('Cache-Control', 'no-cache').sendFile(join(WEB_DIST, 'index.html'))
    })
  }
  app.use(errorHandler)
  return app
}
