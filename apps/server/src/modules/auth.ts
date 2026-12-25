import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Request, RequestHandler, Response } from 'express'
import { Router } from 'express'
import { deleteAccountSchema, loginSchema, passwordSchema, profileSchema, registerSchema, type Locale, type RegistrationDto, type UserDto } from '@hum/shared'
import { config } from '../config.ts'
import { prisma } from '../db.ts'
import { Prisma, type User } from '../generated/prisma/client.ts'
import { ApiError, fieldError, notFound } from '../http/errors.ts'
import { log } from '../log.ts'
import { freshDemo, isDemo } from './demo.ts'

const COOKIE = 'hum_session'
const SESSION_MS = 30 * 24 * 60 * 60 * 1000
const DEMO_SESSION_MS = 2 * 60 * 60 * 1000
// OWASP scrypt profile that needs 32 MB per hash, which fits a small container.
const SCRYPT = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, SCRYPT, (error, key) => (error ? reject(error) : resolve(key))),
  )

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt = '', key = ''] = stored.split(':')
  const expected = Buffer.from(key, 'base64')
  const actual = await derive(password, Buffer.from(salt, 'base64'))
  return expected.length === actual.length && timingSafeEqual(actual, expected)
}

// Verified when the email is unknown, so both cases take the same time.
const decoyHash = hashPassword(randomBytes(16).toString('hex'))

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

function readToken(req: Request): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, value] = part.trim().split('=')
    if (name === COOKIE) return value
  }
  return undefined
}

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: config.APP_ORIGIN.startsWith('https:'),
  path: '/',
}

async function startSession(res: Response, userId: string, lasts = SESSION_MS) {
  const token = randomBytes(32).toString('base64url')
  await prisma.session.create({
    data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + lasts) },
  })
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: lasts })
}

export const requireUser: RequestHandler = async (req, res, next) => {
  const token = readToken(req)
  const session = token
    ? await prisma.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } })
    : null
  if (!session || session.expiresAt <= new Date()) throw new ApiError(401, 'UNAUTHENTICATED')
  if (isDemo(session.user)) {
    if (!config.DEMO_ENABLED) throw new ApiError(401, 'UNAUTHENTICATED')
    // Every private route passes through here, so new write endpoints are covered too.
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new ApiError(403, 'DEMO_READ_ONLY')
    await freshDemo()
  }
  res.locals.user = session.user
  res.locals.sessionId = session.id
  next()
}

export const currentUser = (res: Response) => res.locals.user as User

const toDto = (user: User): UserDto => ({
  id: user.id,
  email: user.email,
  name: user.name,
  locale: user.locale as Locale,
  ...(isDemo(user) && { demo: true }),
})

async function confirmPassword(user: User, password: string, field: string) {
  if (!(await verifyPassword(password, user.passwordHash))) throw fieldError(field, 'WRONG_PASSWORD')
}

/** Asks Cloudflare whether the visitor passed the challenge. Any doubt, including an outage, refuses the sign-up. */
async function passedChallenge(token: string): Promise<boolean> {
  if (!config.TURNSTILE_SECRET_KEY) return true
  if (!token) return false
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: config.TURNSTILE_SECRET_KEY, response: token }),
      signal: AbortSignal.timeout(10_000),
    })
    const result = (await res.json()) as { success: boolean; 'error-codes'?: string[] }
    if (result.success !== true) log.warn('Turnstile refused a sign-up', { codes: result['error-codes'] })
    return result.success === true
  } catch (error) {
    log.warn('Turnstile could not be reached', { error })
    return false
  }
}

export function authRoutes(limiter: RequestHandler): Router {
  const router = Router()

  router.get('/auth/registration', (_req, res) => {
    const body: RegistrationDto = { turnstileSiteKey: config.TURNSTILE_SITE_KEY || null, demo: config.DEMO_ENABLED }
    res.json(body)
  })

  router.post('/auth/register', limiter, async (req, res) => {
    if (!config.ALLOW_REGISTRATION) throw new ApiError(403, 'REGISTRATION_CLOSED')
    const { password, 'cf-turnstile-response': token, ...data } = registerSchema.parse(req.body)
    if (!(await passedChallenge(token))) throw new ApiError(403, 'CHALLENGE_FAILED')
    const passwordHash = await hashPassword(password)
    const user = await prisma.$transaction(async (tx) => {
      // Serialises sign-ups so parallel requests cannot exceed the limit.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7341002)`
      if ((await tx.user.count()) >= config.MAX_USERS) throw new ApiError(409, 'REGISTRATION_FULL')
      return tx.user.create({ data: { ...data, passwordHash } })
    }).catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ApiError(409, 'EMAIL_TAKEN', { email: 'EMAIL_TAKEN' })
      }
      throw error
    })
    await startSession(res, user.id)
    res.status(201).json(toDto(user))
  })

  router.post('/auth/login', limiter, async (req, res) => {
    const { email, password } = loginSchema.parse(req.body)
    const user = await prisma.user.findUnique({ where: { email } })
    const valid = await verifyPassword(password, user?.passwordHash ?? (await decoyHash))
    if (!user || !valid) throw new ApiError(401, 'INVALID_CREDENTIALS')
    await startSession(res, user.id)
    res.json(toDto(user))
  })

  router.post('/auth/demo', limiter, async (_req, res) => {
    const user = await freshDemo()
    if (!user) throw notFound()
    await startSession(res, user.id, DEMO_SESSION_MS)
    res.json(toDto(user))
  })

  router.post('/auth/logout', async (req, res) => {
    const token = readToken(req)
    if (token) await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } })
    res.clearCookie(COOKIE, cookieOptions).status(204).end()
  })

  router.get('/me', requireUser, (_req, res) => {
    res.json(toDto(currentUser(res)))
  })

  router.patch('/me', requireUser, async (req, res) => {
    const input = profileSchema.parse(req.body)
    const data = { ...(input.name && { name: input.name }), ...(input.locale && { locale: input.locale }) }
    res.json(toDto(await prisma.user.update({ where: { id: currentUser(res).id }, data })))
  })

  router.put('/me/password', limiter, requireUser, async (req, res) => {
    const input = passwordSchema.parse(req.body)
    const user = currentUser(res)
    await confirmPassword(user, input.currentPassword, 'currentPassword')
    const passwordHash = await hashPassword(input.newPassword)
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
      prisma.session.deleteMany({ where: { userId: user.id, id: { not: res.locals.sessionId as string } } }),
    ])
    res.status(204).end()
  })

  router.delete('/me', limiter, requireUser, async (req, res) => {
    const { password } = deleteAccountSchema.parse(req.body)
    const user = currentUser(res)
    await confirmPassword(user, password, 'password')
    await prisma.user.delete({ where: { id: user.id } })
    res.clearCookie(COOKIE, cookieOptions).status(204).end()
  })

  return router
}
