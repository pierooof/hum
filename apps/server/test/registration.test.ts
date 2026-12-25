import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config } from '../src/config.ts'
import { prisma } from '../src/db.ts'
import { client, PASSWORD, resetDatabase, startApp } from './helpers.ts'

const original = { ...config }
const realFetch = fetch
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
let close: (() => Promise<unknown>) | undefined

const start = async (overrides: Partial<typeof config>) => {
  Object.assign(config, overrides)
  const app = await startApp()
  close = app.close
  return app.base
}
/** Cloudflare is an outside service, so only its answer is faked. */
const cloudflare = (answer: () => Response | Promise<Response>) => {
  const calls: URLSearchParams[] = []
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (url !== SITEVERIFY) return realFetch(url, init)
    calls.push(init.body as URLSearchParams)
    return Promise.resolve().then(answer)
  })
  return calls
}
const register = (base: string, token?: string) =>
  client(base).post('/auth/register', { email: 'a@example.com', password: PASSWORD, name: 'Test', ...(token !== undefined && { 'cf-turnstile-response': token }) })

beforeEach(resetDatabase)
afterEach(async () => {
  vi.unstubAllGlobals()
  Object.assign(config, original)
  await close?.()
})
afterAll(() => prisma.$disconnect())

describe('user limit', () => {
  it('holds when sign-ups arrive together, and frees a place when an account is deleted', async () => {
    const base = await start({ MAX_USERS: 2 })
    const results = await Promise.all(['a', 'b', 'c', 'd'].map((name) => client(base).signUp(`${name}@example.com`)))
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 409, 409])
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('REGISTRATION_FULL')
    await prisma.user.delete({ where: { id: results.find((r) => r.status === 201)!.body.id } })
    expect((await client(base).signUp('e@example.com')).status).toBe(201)
  })
})

describe('Turnstile', () => {
  const keys = { TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET_KEY: 'secret' }

  it('is off without keys', async () => {
    const base = await start({})
    expect((await client(base).get('/auth/registration')).body).toEqual({ turnstileSiteKey: null, demo: false })
    expect((await fetch(`${base}/health/live`)).headers.get('content-security-policy')).not.toContain('challenges.cloudflare.com')
  })

  it('publishes the site key and lets the widget load, never the secret', async () => {
    const base = await start(keys)
    expect((await client(base).get('/auth/registration')).body).toEqual({ turnstileSiteKey: 'site', demo: false })
    const csp = (await fetch(`${base}/health/live`)).headers.get('content-security-policy')
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com;")
    expect(csp).toContain('frame-src https://challenges.cloudflare.com')
  })

  it('creates the account once Cloudflare accepts the token', async () => {
    const calls = cloudflare(() => Response.json({ success: true }))
    expect((await register(await start(keys), 'token')).status).toBe(201)
    expect(calls.map((body) => Object.fromEntries(body))).toEqual([{ secret: 'secret', response: 'token' }])
  })

  it('refuses a missing token without asking Cloudflare', async () => {
    const calls = cloudflare(() => Response.json({ success: true }))
    const res = await register(await start(keys))
    expect([res.status, res.body.error.code, calls.length]).toEqual([403, 'CHALLENGE_FAILED', 0])
  })

  it.each([
    ['a rejected token', () => Response.json({ success: false, 'error-codes': ['timeout-or-duplicate'] })],
    ['an error from Cloudflare', () => new Response('oops', { status: 500 })],
    ['Cloudflare being unreachable', () => Promise.reject(new TypeError('fetch failed'))],
  ])('refuses %s', async (_name, answer) => {
    cloudflare(answer)
    const res = await register(await start(keys), 'token')
    expect([res.status, res.body.error.code]).toEqual([403, 'CHALLENGE_FAILED'])
    expect(await prisma.user.count()).toBe(0)
  })
})
