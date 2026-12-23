import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http, { type RequestListener } from 'node:http'
import https from 'node:https'
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCheck, type CheckDeps } from '../src/checker/check.ts'
import { isPublicAddress, publicOnly } from '../src/checker/guard.ts'

// Lets the checker reach this file's own local server. Only code can pass this in.
const local: CheckDeps = {
  policy: { allowPort: () => true, allowAddress: (address) => address === '127.0.0.1' || isPublicAddress(address) },
  resolve: async (hostname) => (hostname === 'site.test' ? ['127.0.0.1'] : hostname === 'internal.test' ? ['10.0.0.5'] : []),
}

let hits: string[] = []
const routes: Record<string, RequestListener> = {
  '/ok': (_req, res) => res.end('hello'),
  '/empty': (_req, res) => res.writeHead(204).end(),
  '/missing': (_req, res) => res.writeHead(404).end(),
  '/broken': (_req, res) => res.writeHead(500).end(),
  '/redirect': (_req, res) => res.writeHead(302, { location: '/ok' }).end(),
  '/no-location': (_req, res) => res.writeHead(301).end(),
  '/loop': (_req, res) => res.writeHead(302, { location: '/loop' }).end(),
  '/to-private': (_req, res) => res.writeHead(302, { location: 'http://10.0.0.5/' }).end(),
  '/to-private-name': (_req, res) => res.writeHead(302, { location: 'http://internal.test/' }).end(),
  '/to-file': (_req, res) => res.writeHead(302, { location: 'file:///etc/passwd' }).end(),
  '/hang': () => {},
  '/slow-hop': (_req, res) => void setTimeout(() => res.writeHead(302, { location: '/slow-hop' }).end(), 120),
  '/cut': (req) => void req.socket.destroy(),
  '/endless': (_req, res) => {
    res.writeHead(200)
    const timer = setInterval(() => res.write('x'.repeat(1024)), 5)
    res.on('close', () => clearInterval(timer))
  },
}
const server = http.createServer((req, res) => {
  hits.push(`${req.method} ${req.url}`)
  routes[req.url!]!(req, res)
})
let origin: string
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://site.test:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})

const check = (path: string, options: { timeoutMs?: number; method?: 'GET' | 'HEAD' } = {}) => {
  hits = []
  return runCheck({ url: path.startsWith('http') ? path : origin + path, method: 'GET', timeoutMs: 1000, ...options }, local)
}

describe('availability', () => {
  it('reports success, status and latency', async () => {
    expect(await check('/ok')).toEqual({ ok: true, statusCode: 200, latencyMs: expect.any(Number), error: null })
    expect(await check('/empty', { method: 'HEAD' })).toMatchObject({ ok: true, statusCode: 204 })
    expect(hits).toEqual(['HEAD /empty'])
  })
  it('follows redirects', async () => {
    expect(await check('/redirect')).toMatchObject({ ok: true, statusCode: 200 })
  })
  it('does not wait for the body', async () => {
    expect(await check('/endless')).toMatchObject({ ok: true })
  })
  it.each([['/missing', 404], ['/broken', 500], ['/no-location', 301]])('treats %s as an HTTP failure', async (path, statusCode) => {
    expect(await check(path)).toMatchObject({ ok: false, statusCode, error: 'HTTP_STATUS' })
  })
  it('stops redirect loops', async () => {
    expect(await check('/loop')).toMatchObject({ ok: false, error: 'TOO_MANY_REDIRECTS' })
    expect(hits).toHaveLength(6)
  })
})

describe('timeouts and connection errors', () => {
  it('times out when nothing answers', async () => {
    expect(await check('/hang', { timeoutMs: 150 })).toMatchObject({ ok: false, error: 'TIMEOUT' })
  })
  it('shares one deadline across redirects', async () => {
    expect(await check('/slow-hop', { timeoutMs: 300 })).toMatchObject({ ok: false, error: 'TIMEOUT' })
  })
  it('times out while DNS is stuck', async () => {
    const stuck = runCheck({ url: origin, method: 'GET', timeoutMs: 100 }, { ...local, resolve: () => new Promise(() => {}) })
    expect(await stuck).toMatchObject({ error: 'TIMEOUT' })
  })
  it('reports dropped and refused connections', async () => {
    expect(await check('/cut')).toMatchObject({ ok: false, error: 'CONNECTION' })
    const probe = net.createServer().listen(0, '127.0.0.1')
    await new Promise((resolve) => probe.once('listening', resolve))
    const { port } = probe.address() as AddressInfo
    await new Promise((resolve) => probe.close(resolve))
    expect(await check(`http://site.test:${port}/`)).toMatchObject({ ok: false, error: 'CONNECTION' })
  })
  it('reports unknown hosts', async () => {
    expect(await check('http://unknown.test/')).toMatchObject({ ok: false, error: 'DNS' })
  })
  it('verifies certificates', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'statusly-'))
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=site.test', '-addext', 'subjectAltName=DNS:site.test', '-keyout', `${dir}/key`, '-out', `${dir}/cert`], { stdio: 'pipe' })
    const cert = readFileSync(`${dir}/cert`, 'utf8')
    const secure = https.createServer({ key: readFileSync(`${dir}/key`), cert }, (_req, res) => res.end()).listen(0, '127.0.0.1')
    rmSync(dir, { recursive: true })
    await new Promise((resolve) => secure.once('listening', resolve))
    const url = `https://site.test:${(secure.address() as AddressInfo).port}/`
    expect(await check(url)).toMatchObject({ ok: false, error: 'TLS' })
    // Same server, trusted authority: SNI and host verification still use the original name.
    expect(await runCheck({ url, method: 'GET', timeoutMs: 1000 }, { ...local, ca: cert })).toMatchObject({ ok: true })
    secure.close()
  })
})

describe('SSRF', () => {
  const blocked = { ok: false, statusCode: null, latencyMs: null, error: 'BLOCKED_ADDRESS' }
  const port = () => new URL(origin).port

  it.each(['/to-private', '/to-private-name', '/to-file'])('refuses the redirect in %s', async (path) => {
    expect(await check(path)).toEqual(blocked)
    expect(hits).toEqual([`GET ${path}`])
  })

  it('never contacts a local server under the production policy', async () => {
    hits = []
    const deps: CheckDeps = { policy: { ...publicOnly, allowPort: () => true }, resolve: async () => ['127.0.0.1'] }
    for (const host of ['site.test', '127.0.0.1', '2130706433', '[::ffff:127.0.0.1]']) {
      expect(await runCheck({ url: `http://${host}:${port()}/ok`, method: 'GET', timeoutMs: 1000 }, deps)).toEqual(blocked)
    }
    expect(hits).toEqual([])
  })

  it('refuses a name that mixes public and private answers', async () => {
    const deps: CheckDeps = { ...local, policy: publicOnly, resolve: async () => ['93.184.215.14', '192.168.0.1'] }
    expect(await runCheck({ url: 'http://mixed.test/', method: 'GET', timeoutMs: 1000 }, deps)).toEqual(blocked)
  })

  it('resolves once per hop and connects to the validated address', async () => {
    let calls = 0
    // A rebinding server: harmless first answer, private second one.
    const resolve = async () => (++calls === 1 ? ['127.0.0.1'] : ['10.0.0.5'])
    const target = { method: 'GET' as const, timeoutMs: 1000 }
    expect(await runCheck({ url: `${origin}/ok`, ...target }, { ...local, resolve })).toMatchObject({ ok: true })
    expect(calls).toBe(1)
    calls = 0
    expect(await runCheck({ url: `${origin}/redirect`, ...target }, { ...local, resolve })).toEqual(blocked)
    expect(calls).toBe(2)
  })
})
