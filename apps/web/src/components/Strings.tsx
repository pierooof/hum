import type { ReactNode } from 'react'
import type { MonitorState } from '@hum/shared'

export interface HumString { state: MonitorState; latencyMs: number | null }

/** A quick site hums high, with many short waves; a slow one hums low. */
const waves = (latencyMs: number | null) => (latencyMs === null ? 9 : Math.min(18, Math.max(2, Math.round(36 - 3.3 * Math.log2(Math.max(1, latencyMs))))))

function wavePath(count: number) {
  const width = 1000 / count
  let path = 'M0 20'
  for (let i = 0; i < count; i++) {
    const y = i % 2 ? 42 : -2 // Bezier handles that put the crest 16 units from the axis.
    path += `C${(i + 0.364) * width} ${y} ${(i + 0.636) * width} ${y} ${(i + 1) * width} 20`
  }
  return path
}

function StringLine({ state, latencyMs }: HumString) {
  const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, vectorEffect: 'non-scaling-stroke' } as const
  if (state === 'DOWN') return <path d="M0 20H455Q478 20 484 38M516 38Q522 20 545 20H1000" {...line} />
  if (state !== 'UP') return <path d="M0 20H1000" {...line} opacity={0.6} strokeDasharray={state === 'PAUSED' ? '2 8' : undefined} />
  const count = waves(latencyMs)
  const path = wavePath(count)
  return (
    <>
      <path d={path} fill="currentColor" opacity={0.13} />
      <path d={path} fill="currentColor" opacity={0.13} transform="matrix(1 0 0 -1 0 40)" />
      <path d={path} {...line} className="string" style={{ '--ring': `${4.8 - count * 0.13}s` } as React.CSSProperties} />
    </>
  )
}

/** One string per site. Change `pluck` to make them ring again. Decorative: the text beside it says the same. */
export function Strings({ strings, pluck, className = 'h-10' }: { strings: HumString[]; pluck?: number; className?: string }) {
  return (
    <div aria-hidden className="space-y-1">
      {strings.map((string, index) => (
        <svg key={`${index}-${pluck}`} viewBox="0 0 1000 40" preserveAspectRatio="none" className={`block w-full ${className}`}>
          <StringLine {...string} />
        </svg>
      ))}
    </div>
  )
}

export const overallState = (states: MonitorState[]): MonitorState => {
  const live = states.filter((state) => state !== 'PAUSED')
  if (states.length && !live.length) return 'PAUSED'
  if (live.includes('DOWN')) return 'DOWN'
  return live.length && live.every((state) => state === 'UP') ? 'UP' : 'PENDING'
}

export function Plate({ state, children, className = '' }: { state: MonitorState; children: ReactNode; className?: string }) {
  return <section data-state={state} className={`plate ${className}`}>{children}</section>
}
