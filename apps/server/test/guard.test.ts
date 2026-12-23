import { describe, expect, it } from 'vitest'
import { assertUrlAllowed, isPublicAddress } from '../src/checker/guard.ts'

describe('isPublicAddress', () => {
  it.each([
    '0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1', '127.255.255.254', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.0.0.1', '192.0.2.1', '192.168.1.1', '198.18.0.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
    '168.63.129.16', '::', '::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '::7f00:1', '64:ff9b::7f00:1', '64:ff9b:1::1',
    '100::1', '2001::1', '2001:db8::1', '2002:7f00:1::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fec0::1', 'ff02::1', 'fd00:ec2::254', 'not-an-ip', '',
  ])('blocks %s', (address) => expect(isPublicAddress(address)).toBe(false))

  it.each(['1.1.1.1', '8.8.8.8', '172.15.0.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('allows %s', (address) =>
    expect(isPublicAddress(address)).toBe(true),
  )
})

describe('assertUrlAllowed', () => {
  it.each([
    'ftp://example.com', 'file:///etc/passwd', 'gopher://example.com', 'http://user:pass@example.com', 'http://example.com:22', 'http://example.com:5432',
    'http://localhost', 'http://localhost.', 'http://foo.localhost', 'http://postgres', 'http://postgres.railway.internal', 'http://printer.local',
    'http://metadata.google.internal./', 'http://127.0.0.1', 'http://127.1', 'http://2130706433', 'http://0x7f000001', 'http://0177.0.0.1', 'http://0', 'http://[::1]',
    'http://[::ffff:127.0.0.1]', 'http://169.254.169.254/latest/meta-data', 'http://１２７.0.0.1',
  ])('rejects %s', (url) => expect(() => assertUrlAllowed(new URL(url))).toThrow())

  it.each(['https://example.com', 'http://example.com:8080/path?q=1', 'https://1.1.1.1', 'https://xn--bcher-kva.example/'])('accepts %s', (url) =>
    expect(() => assertUrlAllowed(new URL(url))).not.toThrow(),
  )
})
