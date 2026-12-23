import { Resolver } from 'node:dns/promises'
import { isIP, type LookupFunction } from 'node:net'
import ipaddr from 'ipaddr.js'

/** Raised for any target the checker must not contact. */
export class BlockedTargetError extends Error {}
export class DnsError extends Error {}

export interface TargetPolicy {
  allowPort(port: number): boolean
  allowAddress(address: string): boolean
}
export type Resolve = (hostname: string) => Promise<string[]>

const PORTS = new Set([80, 443, 8080, 8443])
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa']
// Cloud metadata endpoints that sit in public address space.
const BLOCKED_PUBLIC = new Set(['168.63.129.16'])

/** Default deny: only globally routable unicast addresses pass. */
export function isPublicAddress(address: string): boolean {
  if (!isIP(address)) return false
  const parsed = ipaddr.process(address) // unwraps ::ffff:a.b.c.d
  if (parsed.range() !== 'unicast') return false
  // Outside 2000::/3 IPv6 has no global unicast, whatever the library's list says.
  if (parsed.kind() === 'ipv6' && ((parsed as ipaddr.IPv6).parts[0]! & 0xe000) !== 0x2000) return false
  return !BLOCKED_PUBLIC.has(parsed.toString())
}

export const publicOnly: TargetPolicy = {
  allowPort: (port) => PORTS.has(port),
  allowAddress: isPublicAddress,
}

/** Without IPv6 brackets or the root dot, so equivalent spellings compare equal. */
export const bareHostname = (url: URL) => url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')

/** Everything that can be decided without DNS. Runs on save and again on every hop. */
export function assertUrlAllowed(url: URL, policy: TargetPolicy = publicOnly): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedTargetError('protocol')
  if (url.username || url.password) throw new BlockedTargetError('credentials')
  if (!policy.allowPort(Number(url.port) || (url.protocol === 'https:' ? 443 : 80))) throw new BlockedTargetError('port')

  const hostname = bareHostname(url)
  // Node never calls lookup() for IP literals, so they are decided here.
  if (isIP(hostname)) {
    if (!policy.allowAddress(hostname)) throw new BlockedTargetError('address')
    return
  }
  if (!hostname.includes('.') || BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    throw new BlockedTargetError('hostname')
  }
}

const resolver = new Resolver({ timeout: 3000, tries: 2 })

/** Queries DNS directly: dns.lookup would tie up the libuv thread pool and read /etc/hosts. */
export const resolvePublicDns: Resolve = async (hostname) => {
  const answers = await Promise.allSettled([resolver.resolve4(hostname), resolver.resolve6(hostname)])
  return answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : []))
}

/**
 * lookup() for http.request. The socket connects to the very addresses validated here,
 * so a DNS answer that changes later (rebinding) has no second resolution to poison.
 */
export function guardedLookup(policy: TargetPolicy, resolve: Resolve): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        if (addresses.length === 0) return callback(new DnsError(hostname), '')
        if (!addresses.every((address) => policy.allowAddress(address))) {
          return callback(new BlockedTargetError('address'), '')
        }
        const list = addresses.map((address) => ({ address, family: isIP(address) }))
        if (options.all) callback(null, list)
        else callback(null, list[0]!.address, list[0]!.family)
      },
      () => callback(new DnsError(hostname), ''),
    )
  }
}
