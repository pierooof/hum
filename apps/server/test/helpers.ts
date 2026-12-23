import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { prisma } from '../src/db.ts'
import type { Prisma } from '../src/generated/prisma/client.ts'
import { createApp } from '../src/http/app.ts'

export const ORIGIN = 'http://localhost:5180'
export const PASSWORD = 'correct horse battery'

export async function resetDatabase() {
  await prisma.$executeRaw`TRUNCATE "user", worker_heartbeat CASCADE`
}

export async function startApp(options?: { rateLimits: boolean }) {
  const server: Server = createApp(options ?? { rateLimits: false }).listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { base, close: () => new Promise((resolve) => server.close(resolve)) }
}

export function client(base: string) {
  let cookie = ''
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie, ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
    const setCookie = res.headers.get('set-cookie')
    if (setCookie) cookie = setCookie.split(';')[0]!
    const text = await res.text()
    return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as any }
  }
  return {
    call,
    get: (path: string) => call('GET', path),
    post: (path: string, body?: unknown) => call('POST', path, body),
    signUp: (email: string) => call('POST', '/auth/register', { email, password: PASSWORD, name: 'Test' }),
  }
}

let sequence = 0
export async function createUser() {
  return prisma.user.create({ data: { email: `user${++sequence}-${Date.now()}@example.com`, name: 'Test', passwordHash: 'x:x' } })
}
export async function createMonitor(userId: string, data: Partial<Prisma.MonitorUncheckedCreateInput> = {}) {
  return prisma.monitor.create({
    data: { userId, name: 'Site', url: 'https://example.com/', hostname: 'example.com', intervalSeconds: 60, timeoutMs: 1000, ...data },
  })
}
