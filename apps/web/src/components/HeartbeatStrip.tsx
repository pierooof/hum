import { useState } from 'react'
import type { IncidentDto, MonitorSummaryDto } from '@statusly/shared'
import { useI18n } from '../i18n/index.tsx'
import { toSlots } from '../lib/series.ts'
import { useWidth } from '../lib/use-width.ts'

const UNIT = 10
const BAR = 6

interface Props {
  monitor: Pick<MonitorSummaryDto, 'beats' | 'intervalSeconds' | 'enabled'>
  height?: number
  incidents?: IncidentDto[]
}

/** One bar per check. Height is latency, a broken bar is a failure and a dot is a missing check. */
export function HeartbeatStrip({ monitor, height = 32, incidents = [] }: Props) {
  const { t, f } = useI18n()
  const [active, setActive] = useState<number | null>(null)
  const [ref, available] = useWidth<HTMLDivElement>()
  // Narrow screens show fewer checks instead of thinner bars.
  const size = Math.max(1, Math.floor(available / UNIT))
  const slots = toSlots(monitor.beats, monitor.intervalSeconds, size, monitor.enabled ? Date.now() : null)
  const offset = size - slots.length // The newest check always sits at the right edge.
  const slowest = Math.max(1, ...slots.map((slot) => (slot?.ok ? (slot.latencyMs ?? 0) : 0)))
  const beats = slots.filter((slot) => slot !== null)
  const width = size * UNIT
  const label = beats.length ? t.monitors.strip(beats.filter((beat) => beat.ok).length, beats.length) : t.monitors.stripEmpty

  const brackets = incidents.flatMap((incident) => {
    const covered = slots.flatMap((slot, index) =>
      slot && slot.at >= incident.startedAt && (!incident.resolvedAt || slot.at < incident.resolvedAt) ? [index] : [],
    )
    return covered.length ? [{ incident, from: covered[0]!, to: covered.at(-1)! }] : []
  })
  const slot = active === null ? undefined : slots[active - offset]
  const left = active === null ? 0 : ((active + 0.5) / size) * 100

  return (
    <div ref={ref} className="relative">
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="block w-full"
        style={{ height }}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          const index = Math.floor(((event.clientX - box.left) / box.width) * size)
          setActive(index >= offset && index < size ? index : null)
        }}
        onPointerLeave={() => setActive(null)}
      >
        <rect width={width} height={height} fill="transparent" />
        {Array.from({ length: size }, (_, position) => {
          const beat = slots[position - offset]
          const x = position * UNIT + (UNIT - BAR) / 2
          const dim = active !== null && active !== position ? 0.45 : 1
          if (!beat) return <rect key={position} x={x} y={height - 2} width={BAR} height={2} className="fill-edge" />
          if (!beat.ok) {
            const half = height * 0.38
            return (
              <g key={position} className="fill-down" opacity={dim}>
                <rect x={x} y={0} width={BAR} height={half} />
                <rect x={x} y={height - half} width={BAR} height={half} />
              </g>
            )
          }
          const bar = Math.max(3, height * (0.2 + 0.8 * ((beat.latencyMs ?? 0) / slowest)))
          return <rect key={position} x={x} y={height - bar} width={BAR} height={bar} className="fill-up" opacity={dim} />
        })}
      </svg>

      {brackets.length > 0 && (
        <div className="relative mt-2 h-7">
          {brackets.map(({ incident, from, to }) => {
            const start = ((from + offset) / size) * 100
            return (
              <div key={incident.id} className="absolute top-0" style={{ left: `${start}%`, width: `${((to - from + 1) / size) * 100}%` }}>
                <div className="h-1.5 border-x border-b border-down" />
                <p className={`figures absolute top-2 whitespace-nowrap text-xs text-soft ${start > 60 ? 'right-0' : 'left-0'}`}>
                  {f.duration(incident.startedAt, incident.resolvedAt ?? Date.now())}
                </p>
              </div>
            )
          })}
        </div>
      )}

      {active !== null && (
        <div
          className="figures pointer-events-none absolute bottom-full z-10 mb-2 whitespace-nowrap rounded-md border border-line bg-raised px-2 py-1 text-xs"
          style={{ left: `${left}%`, transform: `translateX(${left > 75 ? '-100%' : left < 25 ? '0' : '-50%'})` }}
        >
          {slot ? `${f.shortDateTime(slot.at)}  ${slot.ok ? f.ms(slot.latencyMs) : t.state.DOWN}` : t.monitors.noCheck}
        </div>
      )}
    </div>
  )
}
