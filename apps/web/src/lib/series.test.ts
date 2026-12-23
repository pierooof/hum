import { describe, expect, it } from 'vitest'
import { formatters } from './format.ts'
import { toChart, toSlots } from './series.ts'

const beat = (minute: number) => ({ at: new Date(minute * 60_000).toISOString(), ok: true, latencyMs: minute })
const shape = (slots: ReturnType<typeof toSlots>) => slots.map((slot) => (slot ? '|' : '.')).join('')

describe('toSlots', () => {
  it('tolerates scheduling jitter', () => expect(shape(toSlots([beat(0), beat(1.2), beat(2.1)], 60, 10, 2.9 * 60_000))).toBe('|||'))
  it('leaves gaps for missing checks', () => expect(shape(toSlots([beat(0), beat(3)], 60, 10, null))).toBe('|..|'))
  it('shows silence up to now and keeps the newest slots', () => expect(shape(toSlots([beat(0), beat(1)], 60, 4, 4 * 60_000))).toBe('||..'))
  it('caps long silences', () => expect(shape(toSlots([beat(0), beat(1e6)], 60, 5, null))).toBe('....|'))
  it('is empty without checks', () => expect(toSlots([], 60, 5, 1e9)).toEqual([]))
})

it('toChart breaks the line over gaps and marks failures', () => {
  const point = (minute: number, down = 0) => ({ at: new Date(minute * 60_000).toISOString(), latencyMs: down ? null : 10, up: down ? 0 : 1, down })
  expect(toChart([point(0), point(1, 1), point(9)], 60_000).map((p) => [p.latency, p.failed])).toEqual([[10, null], [null, 0], [null, null], [10, null]])
})

it('formats durations and uptime', () => {
  const f = formatters('en')
  expect(f.duration('2026-01-01T00:00:00Z', '2026-01-01T02:05:09Z')).toBe('2 h 5 min')
  expect(f.duration('2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')).toBe('0 s')
  expect([f.uptime(99.99), f.uptime(100), f.uptime(null)]).toEqual(['99.99%', '100%', '–'])
  expect(f.ago('2026-01-01T00:00:00Z', Date.parse('2026-01-01T00:03:20Z'))).toBe('3 minutes ago')
})
