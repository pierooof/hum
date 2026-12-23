import http from 'node:http'
import https from 'node:https'
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
import type { CheckError } from '@statusly/shared'
import { config } from '../config.ts'
import { assertUrlAllowed, BlockedTargetError, DnsError, guardedLookup, publicOnly, resolvePublicDns, type Resolve, type TargetPolicy } from './guard.ts'

// Node's 250 ms per address reports distant but healthy hosts as down.
setDefaultAutoSelectFamilyAttemptTimeout(1000)

const MAX_REDIRECTS = 5
const REDIRECTS = new Set([301, 302, 303, 307, 308])

export interface CheckTarget { url: string; method: 'GET' | 'HEAD'; timeoutMs: number }
export interface CheckOutcome {
  ok: boolean
  statusCode: number | null
  latencyMs: number | null
  error: CheckError | null
}
/** Tests pass their own policy in code. No environment variable can relax it. */
export interface CheckDeps { policy: TargetPolicy; resolve: Resolve; ca?: string }

const defaults: CheckDeps = { policy: publicOnly, resolve: resolvePublicDns }

function requestHead(url: URL, method: string, signal: AbortSignal, deps: CheckDeps) {
  return new Promise<{ status: number; location: string | undefined }>((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http
    const req = client.request(url, {
      method,
      signal,
      agent: false,
      lookup: guardedLookup(deps.policy, deps.resolve),
      maxHeaderSize: 16 * 1024,
      headers: { 'user-agent': config.CHECKER_USER_AGENT, accept: '*/*', connection: 'close' },
      ...(deps.ca && { ca: deps.ca }),
    })
    req.on('response', (res) => {
      resolve({ status: res.statusCode ?? 0, location: res.headers.location })
      res.on('error', () => {})
      res.destroy() // The body is never read, stored or returned.
    })
    req.on('error', reject)
    req.end()
  })
}

function classify(error: unknown): CheckError {
  if (error instanceof BlockedTargetError) return 'BLOCKED_ADDRESS'
  if (error instanceof DnsError) return 'DNS'
  const code = String((error as { code?: unknown })?.code ?? '')
  if (/^(E(CONN|HOST|NET|ADDR)|EPIPE|ETIMEDOUT|HPE_)/.test(code)) return 'CONNECTION'
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO|EPROTO|ERR_TLS/.test(code)) return 'TLS'
  return 'INTERNAL'
}

export async function runCheck(target: CheckTarget, deps: CheckDeps = defaults): Promise<CheckOutcome> {
  const signal = AbortSignal.timeout(target.timeoutMs) // One deadline for the whole redirect chain.
  const startedAt = performance.now()
  const elapsed = () => Math.round(performance.now() - startedAt)
  let url = new URL(target.url)
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      assertUrlAllowed(url, deps.policy)
      const { status, location } = await requestHead(url, target.method, signal, deps)
      if (REDIRECTS.has(status) && location && URL.canParse(location, url.href)) {
        url = new URL(location, url)
        continue
      }
      const ok = status >= 200 && status < 300
      return { ok, statusCode: status, latencyMs: elapsed(), error: ok ? null : 'HTTP_STATUS' }
    }
    return { ok: false, statusCode: null, latencyMs: elapsed(), error: 'TOO_MANY_REDIRECTS' }
  } catch (error) {
    if (signal.aborted) return { ok: false, statusCode: null, latencyMs: null, error: 'TIMEOUT' }
    return { ok: false, statusCode: null, latencyMs: null, error: classify(error) }
  }
}
