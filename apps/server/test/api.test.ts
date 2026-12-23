import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/db.ts'
import { startQueue, stopQueue } from '../src/jobs/queue.ts'
import { client, ORIGIN, PASSWORD, resetDatabase, startApp } from './helpers.ts'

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
beforeEach(resetDatabase)

const signedIn = async (email: string) => {
  const api = client(app.base)
  expect((await api.signUp(email)).status).toBe(201)
  return api
}
const site = { name: 'Site', url: 'https://example.com' }

describe('authentication', () => {
  it('registers, normalises the email and hides secrets', async () => {
    const api = client(app.base)
    const { status, body, headers } = await api.signUp('  Ana@Example.com ')
    expect(status).toBe(201)
    expect(body).toEqual({ id: expect.any(String), email: 'ana@example.com', name: 'Test', locale: 'en' })
    expect(headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax/)
    expect((await prisma.session.findFirstOrThrow()).tokenHash).toMatch(/^[0-9a-f]{64}$/)
    expect((await client(app.base).signUp('ana@example.com')).body.error.code).toBe('EMAIL_TAKEN')
  })

  it('answers alike for an unknown email and a wrong password', async () => {
    await signedIn('a@example.com')
    const wrong = await client(app.base).post('/auth/login', { email: 'a@example.com', password: 'nope' })
    const unknown = await client(app.base).post('/auth/login', { email: 'b@example.com', password: 'nope' })
    for (const res of [wrong, unknown]) expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_CREDENTIALS'])
  })

  it('ends the session on logout and on expiry', async () => {
    const api = await signedIn('a@example.com')
    const other = client(app.base)
    await other.post('/auth/login', { email: 'a@example.com', password: PASSWORD })
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } })
    expect((await other.get('/me')).status).toBe(401)
    await api.post('/auth/login', { email: 'a@example.com', password: PASSWORD })
    expect((await api.get('/me')).status).toBe(200)
    expect((await api.post('/auth/logout')).status).toBe(204)
    expect((await api.get('/me')).status).toBe(401)
  })

  it('changing the password closes other sessions only', async () => {
    const api = await signedIn('a@example.com')
    const other = client(app.base)
    await other.post('/auth/login', { email: 'a@example.com', password: PASSWORD })
    const next = 'another long password'
    expect((await api.call('PUT', '/me/password', { currentPassword: 'wrong', newPassword: next })).body.error.fields).toEqual({ currentPassword: 'WRONG_PASSWORD' })
    expect((await api.call('PUT', '/me/password', { currentPassword: PASSWORD, newPassword: next })).status).toBe(204)
    expect((await api.get('/me')).status).toBe(200)
    expect((await other.get('/me')).status).toBe(401)
    expect((await other.post('/auth/login', { email: 'a@example.com', password: next })).status).toBe(200)
  })

  it('deletes the account with its data', async () => {
    const api = await signedIn('a@example.com')
    await api.post('/monitors', site)
    expect((await api.call('DELETE', '/me', { password: 'wrong' })).status).toBe(422)
    expect((await api.call('DELETE', '/me', { password: PASSWORD })).status).toBe(204)
    expect([await prisma.user.count(), await prisma.monitor.count(), await prisma.session.count()]).toEqual([0, 0, 0])
  })

  it('rejects writes from another origin', async () => {
    const api = await signedIn('a@example.com')
    for (const origin of ['https://evil.example', 'null', `${ORIGIN}.evil.example`]) {
      expect((await api.call('POST', '/monitors', site, { origin })).status).toBe(403)
    }
    expect(await prisma.monitor.count()).toBe(0)
  })

  it('requires a session on every private route', async () => {
    const api = client(app.base)
    const id = crypto.randomUUID()
    const paths = ['/me', '/monitors', `/monitors/${id}`, `/monitors/${id}/checks`, `/monitors/${id}/metrics`, '/incidents', '/status-pages', `/status-pages/${id}`, '/system/status']
    for (const path of paths) expect((await api.get(path)).status, path).toBe(401)
  })

  it('limits login attempts', async () => {
    const limited = await startApp({ rateLimits: true })
    const statuses = []
    for (let i = 0; i < 11; i++) statuses.push((await client(limited.base).post('/auth/login', {})).status)
    await limited.close()
    expect(statuses).toEqual([...Array(10).fill(422), 429])
  })
})

describe('monitors', () => {
  it('creates with defaults and assumes https', async () => {
    const api = await signedIn('a@example.com')
    const { status, body } = await api.post('/monitors', { name: ' Blog ', url: 'example.com/blog#top' })
    expect(status).toBe(201)
    expect(body).toMatchObject({ name: 'Blog', url: 'https://example.com/blog', method: 'GET', intervalSeconds: 300, timeoutSeconds: 10, enabled: true, state: 'PENDING' })
    expect((await api.get('/monitors')).body).toMatchObject([{ id: body.id, beats: [], uptime: { '7d': { uptime: null } } }])
  })

  it.each([
    ['http://localhost', 'URL_NOT_ALLOWED'], ['http://10.0.0.1', 'URL_NOT_ALLOWED'], ['http://db.railway.internal', 'URL_NOT_ALLOWED'],
    ['http://example.com:22', 'URL_NOT_ALLOWED'], ['ftp://example.com', 'URL_NOT_ALLOWED'], ['http://', 'INVALID_URL'], ['', 'REQUIRED'],
  ])('refuses %s', async (url, code) => {
    const api = await signedIn('a@example.com')
    const created = await api.post('/monitors', { name: 'x', url })
    expect([created.status, created.body.error.fields]).toEqual([422, { url: code }])
    const { id } = (await api.post('/monitors', site)).body
    expect((await api.call('PATCH', `/monitors/${id}`, { url })).body.error.fields).toEqual({ url: code })
  })

  it('enforces quotas under parallel requests', async () => {
    const api = await signedIn('a@example.com')
    const sameHost = await Promise.all(Array.from({ length: 6 }, () => api.post('/monitors', site)))
    expect(sameHost.filter((r) => r.status === 201)).toHaveLength(3)
    const dotted = await api.post('/monitors', { name: 'x', url: 'https://example.com.' })
    expect(dotted.body.error.fields).toEqual({ url: 'HOST_LIMIT_REACHED' })
    const many = await Promise.all(Array.from({ length: 12 }, (_, i) => api.post('/monitors', { name: 'x', url: `https://s${i}.example.com` })))
    expect(many.filter((r) => r.status === 201)).toHaveLength(7)
    expect(many.find((r) => r.status !== 201)!.body.error.code).toBe('MONITOR_LIMIT_REACHED')
  })

  it.each([
    ['pausing', { enabled: false }, 'PAUSED', 'PAUSED'],
    ['changing the URL', { url: 'https://example.org' }, 'CONFIG_CHANGED', 'PENDING'],
    ['changing the method', { method: 'HEAD' }, 'CONFIG_CHANGED', 'PENDING'],
  ])('%s closes the open incident', async (_name, change, resolution, state) => {
    const api = await signedIn('a@example.com')
    const { id } = (await api.post('/monitors', site)).body
    await prisma.monitor.update({ where: { id }, data: { state: 'DOWN', consecutiveFailures: 4 } })
    await prisma.incident.create({ data: { monitorId: id, startedAt: new Date(), cause: 'TIMEOUT' } })
    expect((await api.call('PATCH', `/monitors/${id}`, change)).body.state).toBe(state)
    expect(await prisma.incident.findFirst()).toMatchObject({ resolution, resolvedAt: expect.any(Date) })
    expect(await prisma.monitor.findFirst()).toMatchObject({ consecutiveFailures: 0, configVersion: 2 })
  })

  it('renaming keeps the current state', async () => {
    const api = await signedIn('a@example.com')
    const { id } = (await api.post('/monitors', site)).body
    await prisma.monitor.update({ where: { id }, data: { state: 'UP' } })
    expect((await api.call('PATCH', `/monitors/${id}`, { name: 'New', url: site.url })).body).toMatchObject({ name: 'New', state: 'UP' })
  })

  it('queues a manual check, with a cooldown', async () => {
    const api = await signedIn('a@example.com')
    const { id } = (await api.post('/monitors', site)).body
    expect((await api.post(`/monitors/${id}/checks`)).status).toBe(202)
    expect((await api.post(`/monitors/${id}/checks`)).body.error.code).toBe('CHECK_IN_PROGRESS')
    await prisma.checkResult.create({ data: { monitorId: id, scheduledAt: new Date(), checkedAt: new Date(), trigger: 'MANUAL', ok: true } })
    expect((await api.post(`/monitors/${id}/checks`)).body.error.code).toBe('CHECK_COOLDOWN')
    await api.call('PATCH', `/monitors/${id}`, { enabled: false })
    expect((await api.post(`/monitors/${id}/checks`)).body.error.code).toBe('MONITOR_PAUSED')
  })

  it('pages through the history', async () => {
    const api = await signedIn('a@example.com')
    const { id } = (await api.post('/monitors', site)).body
    await prisma.checkResult.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({ monitorId: id, scheduledAt: new Date(i), checkedAt: new Date(i), trigger: 'SCHEDULED' as const, ok: true, latencyMs: i })),
    })
    const first = (await api.get(`/monitors/${id}/checks?limit=3`)).body
    const second = (await api.get(`/monitors/${id}/checks?limit=3&cursor=${first.nextCursor}`)).body
    expect([...first.items, ...second.items].map((c) => c.latencyMs)).toEqual([4, 3, 2, 1, 0])
    expect(second.nextCursor).toBeNull()
    expect((await api.get(`/monitors/${id}/checks?cursor=abc`)).status).toBe(422)
  })
})

it('hides other users data behind 404', async () => {
  const [ana, eve] = [await signedIn('ana@example.com'), await signedIn('eve@example.com')]
  const monitor = (await ana.post('/monitors', site)).body
  const page = (await ana.post('/status-pages', { title: 'Ana', slug: 'ana', monitors: [{ monitorId: monitor.id, displayName: 'x' }] })).body
  await prisma.incident.create({ data: { monitorId: monitor.id, startedAt: new Date(), cause: 'DNS' } })

  const path = `/monitors/${monitor.id}`
  const attempts = [
    eve.get(path), eve.get(`${path}/checks`), eve.get(`${path}/metrics`), eve.post(`${path}/checks`), eve.call('PATCH', path, { enabled: false }), eve.call('DELETE', path),
    eve.get(`/status-pages/${page.id}`), eve.call('PUT', `/status-pages/${page.id}`, { title: 'Eve', slug: 'eve' }), eve.call('DELETE', `/status-pages/${page.id}`),
    eve.get('/monitors/not-a-uuid'),
  ]
  for (const res of await Promise.all(attempts)) expect(res.status).toBe(404)
  expect((await eve.get('/monitors')).body).toEqual([])
  expect((await eve.get(`/incidents?monitorId=${monitor.id}`)).body.items).toEqual([])
  expect((await eve.get(`/incidents?cursor=${(await prisma.incident.findFirstOrThrow()).id}`)).body.items).toEqual([])
  const stolen = await eve.post('/status-pages', { title: 'Eve', slug: 'eve', monitors: [{ monitorId: monitor.id, displayName: 'x' }] })
  expect(stolen.body.error.fields).toEqual({ monitors: 'INVALID' })
  expect((await ana.get(path)).body.enabled).toBe(true)
  expect((await ana.get('/incidents')).body.items).toHaveLength(1)
})

describe('status pages', () => {
  it('publishes without leaking private data', async () => {
    const api = await signedIn('a@example.com')
    const monitor = (await api.post('/monitors', { name: 'Internal name', url: 'https://secret-host.example.com/token' })).body
    await prisma.incident.create({ data: { monitorId: monitor.id, startedAt: new Date(), cause: 'TIMEOUT' } })
    const page = { title: 'Acme', slug: 'acme', monitors: [{ monitorId: monitor.id, displayName: 'Website' }] }
    const { id } = (await api.post('/status-pages', page)).body

    const visitor = client(app.base)
    expect((await visitor.get('/public/status-pages/acme')).status).toBe(404)
    await api.call('PUT', `/status-pages/${id}`, { ...page, published: true })
    const { status, body } = await visitor.get('/public/status-pages/acme')
    expect(status).toBe(200)
    expect(body).toMatchObject({ title: 'Acme', monitors: [{ name: 'Website', state: 'PENDING', uptime90d: null }], incidents: [{ monitorName: 'Website', cause: 'TIMEOUT' }] })
    expect(body.monitors[0].days).toHaveLength(90)
    const text = JSON.stringify(body)
    for (const secret of ['secret-host', 'token', 'Internal name', 'a@example.com', monitor.id]) expect(text).not.toContain(secret)
  })

  it('validates slugs, uniqueness and quota', async () => {
    const api = await signedIn('a@example.com')
    for (const slug of ['-a', 'a b', 'a/b', '']) expect((await api.post('/status-pages', { title: 'x', slug })).body.error.fields).toEqual({ slug: 'INVALID_SLUG' })
    await api.post('/status-pages', { title: 'x', slug: 'one' })
    expect((await api.post('/status-pages', { title: 'x', slug: 'ONE' })).body.error.code).toBe('SLUG_TAKEN')
    await api.post('/status-pages', { title: 'x', slug: 'two' })
    await api.post('/status-pages', { title: 'x', slug: 'three' })
    expect((await api.post('/status-pages', { title: 'x', slug: 'four' })).body.error.code).toBe('PAGE_LIMIT_REACHED')
  })
})

it('handles malformed input and unknown routes', async () => {
  const api = await signedIn('a@example.com')
  const raw = await fetch(`${app.base}/api/v1/monitors`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: '{' })
  expect(raw.status).toBe(400)
  expect((await api.post('/monitors', { ...site, name: 'x'.repeat(40_000) })).status).toBe(413)
  expect((await api.get('/nope')).status).toBe(404)
  expect((await fetch(`${app.base}/health/ready`)).status).toBe(200)
})

it('reports whether the worker is alive', async () => {
  const api = await signedIn('a@example.com')
  expect((await api.get('/system/status')).body).toEqual({ workerHealthy: false, lastTickAt: null })
  await prisma.workerHeartbeat.create({ data: { lastTickAt: new Date() } })
  expect((await api.get('/system/status')).body.workerHealthy).toBe(true)
})

describe('rate limits', () => {
  it('counts each visitor apart and ignores a forged X-Forwarded-For', async () => {
    const limited = await startApp({ rateLimits: true })
    const login = (ip: string, forged: string) =>
      client(limited.base).call('POST', '/auth/login', { email: 'a@example.com', password: 'nope' }, { 'x-real-ip': ip, 'x-forwarded-for': forged })
    const first = await Promise.all(Array.from({ length: 11 }, (_, i) => login('198.51.100.1', `203.0.113.${i}`)))
    expect(first.filter((res) => res.status === 429)).toHaveLength(1)
    expect((await login('198.51.100.2', '203.0.113.1')).status).toBe(401)
    await limited.close()
  })
})
