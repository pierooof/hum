import type { Router } from 'express'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { config } from '../src/config.ts'
import { prisma } from '../src/db.ts'
import { createApp } from '../src/http/app.ts'
import { cleanup } from '../src/jobs/cleanup.ts'
import { startQueue, stopQueue } from '../src/jobs/queue.ts'
import { tick } from '../src/jobs/scheduler.ts'
import { client, createMonitor, createUser, PASSWORD, resetDatabase, startApp } from './helpers.ts'

const DAY = 86_400_000
let app: Awaited<ReturnType<typeof startApp>>
beforeAll(async () => {
  await startQueue('web')
  app = await startApp()
})
afterAll(async () => {
  await app.close()
  await stopQueue()
  await prisma.$disconnect()
})
beforeEach(async () => {
  config.DEMO_ENABLED = true
  await resetDatabase()
})
afterEach(() => {
  vi.useRealTimers()
  config.DEMO_ENABLED = false
})

const demo = async () => {
  const api = client(app.base)
  expect((await api.post('/auth/demo')).status).toBe(200)
  return api
}

interface Layer { route?: { path: string; stack: { method: string }[] }; handle: { stack?: Layer[] } }
/** Read from the router itself, so an endpoint added later is tested too. */
function routes(layers: Layer[]): { method: string; path: string }[] {
  return layers.flatMap((layer) =>
    layer.route
      ? [...new Set(layer.route.stack.map((entry) => entry.method.toUpperCase()))].map((method) => ({ method, path: layer.route!.path }))
      : routes(layer.handle.stack ?? []),
  )
}
const all = routes((createApp({ rateLimits: false }).router as Router & { stack: Layer[] }).stack)
// These never act on the signed-in user.
const SESSION_ROUTES = ['/auth/register', '/auth/login', '/auth/demo', '/auth/logout']
const writes = all.filter(({ method, path }) => method !== 'GET' && !SESSION_ROUTES.includes(path))

/** Everything stored, except sessions. */
const snapshot = async (userId?: string) => {
  const monitor = { ...(userId && { userId }) }
  return JSON.stringify(
    [
      await prisma.user.findMany({ where: { ...(userId && { id: userId }) }, orderBy: { id: 'asc' } }),
      await prisma.monitor.findMany({ where: monitor, orderBy: { id: 'asc' } }),
      await prisma.checkResult.findMany({ where: { monitor }, orderBy: { id: 'asc' } }),
      await prisma.monitorHourlyStat.findMany({ where: { monitor }, orderBy: [{ monitorId: 'asc' }, { hourStart: 'asc' }] }),
      await prisma.incident.findMany({ where: { monitor }, orderBy: { id: 'asc' } }),
      await prisma.statusPage.findMany({ where: monitor, include: { monitors: true }, orderBy: { id: 'asc' } }),
    ],
    (_key, value: unknown) => (typeof value === 'bigint' ? String(value) : value),
  )
}

describe('reading', () => {
  it('signs in without credentials, for two hours', async () => {
    const api = client(app.base)
    const res = await api.post('/auth/demo')
    expect(res.body).toEqual({ id: expect.any(String), email: 'demo', name: 'Demo', locale: 'en', demo: true })
    expect(res.headers.get('set-cookie')).toMatch(/Max-Age=7200;.*HttpOnly; SameSite=Lax/)
    expect((await api.get('/me')).body.demo).toBe(true)
    expect((await api.get('/auth/registration')).body.demo).toBe(true)
  })

  it('shows every page with data', async () => {
    const api = await demo()
    const monitors = (await api.get('/monitors')).body
    expect(monitors.map((m: any) => m.state).sort()).toEqual(['DOWN', 'PAUSED', 'PENDING', 'UP', 'UP', 'UP'])
    const { id } = monitors[0]
    expect((await api.get(`/monitors/${id}`)).body.beats).toHaveLength(120)
    expect((await api.get(`/monitors/${id}/checks`)).body.items).toHaveLength(30)
    for (const range of ['24h', '7d', '30d']) expect((await api.get(`/monitors/${id}/metrics?range=${range}`)).body.points.length).toBeGreaterThan(100)
    expect((await api.get('/incidents')).body.items).toHaveLength(5)
    expect((await api.get('/system/status')).status).toBe(200)
    const [page] = (await api.get('/status-pages')).body
    expect((await api.get(`/status-pages/${page.id}`)).status).toBe(200)
    expect((await client(app.base).get(`/public/status-pages/${page.slug}`)).body.monitors).toHaveLength(3)
  })
})

describe('writing', () => {
  it('finds the write endpoints', () => {
    expect(writes.map(({ method, path }) => `${method} ${path}`).sort()).toEqual([
      'DELETE /me', 'DELETE /monitors/:id', 'DELETE /status-pages/:id', 'PATCH /me', 'PATCH /monitors/:id', 'POST /monitors',
      'POST /monitors/:id/checks', 'POST /status-pages', 'PUT /me/password', 'PUT /status-pages/:id',
    ])
  })

  it.each(writes)('rejects $method $path and changes nothing', async ({ method, path }) => {
    const api = await demo()
    const { id } = path.startsWith('/status-pages') ? await prisma.statusPage.findFirstOrThrow() : await prisma.monitor.findFirstOrThrow({ where: { state: 'UP' } })
    const before = await snapshot()
    const body = { name: 'Changed', url: 'https://example.com', title: 'Changed', slug: 'changed', enabled: false, password: PASSWORD, currentPassword: PASSWORD, newPassword: PASSWORD }
    const res = await api.call(method, path.replace(':id', id), body)
    expect([res.status, res.body.error.code]).toEqual([403, 'DEMO_READ_ONLY'])
    expect(await snapshot()).toBe(before)
  })

  it('can sign out, which leaves other demo visitors signed in', async () => {
    const [api, other] = [await demo(), await demo()]
    expect((await api.post('/auth/logout')).status).toBe(204)
    expect((await api.get('/me')).status).toBe(401)
    expect((await other.get('/me')).status).toBe(200)
  })

  it('cannot be registered or logged in to with a password', async () => {
    await demo()
    for (const password of ['', 'demo', PASSWORD]) expect((await client(app.base).post('/auth/login', { email: 'demo', password })).status).toBe(422)
    expect((await client(app.base).signUp('demo')).status).toBe(422)
    const user = await client(app.base)
    await user.signUp('a@example.com')
    expect((await user.post('/status-pages', { title: 'Mine', slug: 'live_demo' })).body.error.fields).toEqual({ slug: 'INVALID_SLUG' })
  })
})

describe('data', () => {
  it('stays recent and complete a month later, with the same links', async () => {
    const api = await demo()
    const ids = (await api.get('/monitors')).body.map((m: any) => m.id)
    const later = Date.now() + 30 * DAY
    vi.useFakeTimers({ now: later, toFake: ['Date'] })
    await cleanup()
    // An old session has ended by now, so the visitor signs in again.
    expect((await api.get('/me')).status).toBe(401)
    const monitors = (await (await demo()).get('/monitors')).body
    expect(monitors.map((m: any) => m.id)).toEqual(ids)
    const active = monitors.filter((m: any) => m.state === 'UP' || m.state === 'DOWN')
    expect(active).toHaveLength(4)
    for (const monitor of active) {
      expect(later - Date.parse(monitor.lastCheckedAt)).toBeLessThanOrEqual(15 * 60_000)
      expect(monitor.beats).toHaveLength(60)
      expect(monitor.uptime['30d'].coverage).toBeGreaterThanOrEqual(99)
    }
  })

  it('is refreshed for a visitor who stays, and when only the public page is opened', async () => {
    const api = await demo()
    const newest = async () => (await prisma.checkResult.findFirstOrThrow({ orderBy: { checkedAt: 'desc' } })).checkedAt.getTime()
    const now = Date.now()
    vi.useFakeTimers({ now: now + 60 * 60_000, toFake: ['Date'] })
    await Promise.all([api.get('/monitors'), api.get('/incidents'), api.get('/me')])
    expect(await newest()).toBeGreaterThan(now + 50 * 60_000)
    vi.setSystemTime(now + 5 * DAY)
    expect((await client(app.base).get('/public/status-pages/live_demo')).status).toBe(200)
    expect(await newest()).toBeGreaterThan(now + 5 * DAY - 10 * 60_000)
    expect([await prisma.user.count(), await prisma.monitor.count(), await prisma.statusPage.count()]).toEqual([1, 6, 1])
  })

  it('never touches other users, even with identical data', async () => {
    const other = await createUser()
    const monitor = await createMonitor(other.id, { url: 'https://shop.example.com/', name: 'Online store' })
    const when = new Date()
    await prisma.checkResult.create({ data: { monitorId: monitor.id, scheduledAt: when, checkedAt: when, trigger: 'SCHEDULED', ok: true } })
    await prisma.incident.create({ data: { monitorId: monitor.id, startedAt: when, cause: 'DNS' } })
    await prisma.statusPage.create({ data: { userId: other.id, slug: 'demo', title: 'Mine', published: true } })
    const before = await snapshot(other.id)
    await demo()
    vi.useFakeTimers({ now: Date.now() + DAY, toFake: ['Date'] })
    await demo()
    expect(await snapshot(other.id)).toBe(before)
  })

  it('is never checked by the worker', async () => {
    await demo()
    expect(await tick(new Date(Date.now() + 365 * DAY))).toBe(0)
  })

  it('is created once when visitors arrive together', async () => {
    await Promise.all([demo(), demo(), demo()])
    expect([await prisma.user.count(), await prisma.monitor.count(), await prisma.session.count()]).toEqual([1, 6, 3])
  })
})

it('leaves normal users able to write and unable to see the demo', async () => {
  await demo()
  const api = client(app.base)
  const { body } = await api.signUp('a@example.com')
  expect(body).not.toHaveProperty('demo')
  expect((await api.get('/monitors')).body).toEqual([])
  const demoMonitor = await prisma.monitor.findFirstOrThrow()
  expect((await api.call('DELETE', `/monitors/${demoMonitor.id}`)).status).toBe(404)
  const { id } = (await api.post('/monitors', { name: 'Site', url: 'https://example.com' })).body
  expect((await api.call('PATCH', `/monitors/${id}`, { name: 'Renamed' })).status).toBe(200)
  expect((await api.post(`/monitors/${id}/checks`)).status).toBe(202)
  expect((await api.post('/status-pages', { title: 'Mine', slug: 'mine' })).status).toBe(201)
  expect((await api.call('PATCH', '/me', { name: 'New' })).status).toBe(200)
  expect((await api.call('DELETE', `/monitors/${id}`)).status).toBe(204)
  expect((await api.call('DELETE', '/me', { password: PASSWORD })).status).toBe(204)
})

it('is unavailable while the variable is off, also for open sessions', async () => {
  const api = await demo()
  config.DEMO_ENABLED = false
  expect((await client(app.base).post('/auth/demo')).status).toBe(404)
  expect((await client(app.base).get('/auth/registration')).body.demo).toBe(false)
  expect((await api.get('/monitors')).status).toBe(401)
  expect((await api.call('PATCH', '/me', { name: 'x' })).status).toBe(401)
  expect((await client(app.base).get('/public/status-pages/live_demo')).status).toBe(404)
  await resetDatabase()
  await client(app.base).post('/auth/demo')
  expect(await prisma.user.count()).toBe(0)
})

it('shares the login limit and needs the same origin', async () => {
  const limited = await startApp({ rateLimits: true })
  const api = client(limited.base)
  const statuses = []
  for (let i = 0; i < 11; i++) statuses.push((await api.post('/auth/demo')).status)
  expect(statuses).toEqual([...Array(10).fill(200), 429])
  expect((await api.post('/auth/login', { email: 'a@example.com', password: 'x' })).status).toBe(429)
  await limited.close()
  expect((await client(app.base).call('POST', '/auth/demo', undefined, { origin: 'https://evil.example' })).status).toBe(403)
})
