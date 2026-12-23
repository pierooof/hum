import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts'
import { RANGES, type MetricsDto, type MonitorDto, type Range } from '@statusly/shared'
import { useI18n } from '../i18n/index.tsx'
import { api } from '../lib/api.ts'
import { toChart, type ChartPoint } from '../lib/series.ts'
import { QueryState } from './ui.tsx'

const HOUR = 3_600_000
const SPAN: Record<Range, number> = { '24h': 24 * HOUR, '7d': 168 * HOUR, '30d': 720 * HOUR }
const axis = { fill: 'var(--color-muted)', fontSize: 12, fontFamily: 'var(--font-mono)' }

function FailureMark({ cx, cy, payload }: { cx?: number; cy?: number; payload?: ChartPoint }) {
  if (cx === undefined || cy === undefined || payload?.failed == null) return null
  return <path d={`M${cx - 5} ${cy - 10}h10l-5 9z`} fill="var(--color-down)" stroke="var(--color-surface)" />
}

export function LatencyChart({ monitor }: { monitor: MonitorDto }) {
  const { t, f } = useI18n()
  const [range, setRange] = useState<Range>('24h')
  const query = useQuery({
    queryKey: ['monitors', monitor.id, 'metrics', range],
    queryFn: () => api<MetricsDto>('GET', `/monitors/${monitor.id}/metrics?range=${range}`),
    refetchInterval: range === '24h' ? 30_000 : 5 * 60_000,
  })
  const points = toChart(query.data?.points ?? [], range === '24h' ? monitor.intervalSeconds * 1000 : HOUR)
  const now = Date.now()
  const start = Math.max(now - SPAN[range], points[0]?.time ?? 0)
  // Within a day the hour is what matters; over longer spans, the date.
  const tick = (value: number) => (now - start <= 24 * HOUR ? f.time(value) : f.day(value))

  return (
    <section className="panel p-5" aria-labelledby="latency-title">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="latency-title" className="font-medium">{t.detail.latency}</h2>
          <p className="mt-0.5 text-[13px] text-muted">
            {range !== '24h' ? t.detail.hourly : query.data?.p95LatencyMs != null ? t.detail.p95(f.ms(query.data.p95LatencyMs)) : ' '}
          </p>
        </div>
        <div role="group" aria-label={t.detail.range} className="flex rounded-lg border border-line p-0.5">
          {RANGES.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={range === option}
              onClick={() => setRange(option)}
              className="h-8 rounded-md px-3 text-[13px] text-soft transition-colors hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink"
            >
              {t.detail.ranges[option]}
            </button>
          ))}
        </div>
      </div>
      <div className="h-72">
        <QueryState query={query}>
          {points.length === 0 ? (
            <p className="grid h-full place-items-center text-muted">{t.detail.noPoints}</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={points} margin={{ top: 8, right: 24, bottom: 0, left: 0 }} accessibilityLayer>
                <CartesianGrid vertical={false} stroke="var(--color-line)" />
                <XAxis dataKey="time" type="number" scale="time" domain={[start, now]} tickFormatter={tick} minTickGap={48} tickLine={false} axisLine={false} tick={axis} tickMargin={8} />
                <YAxis width={64} domain={[0, 'auto']} tickFormatter={(value: number) => f.ms(value)} tickLine={false} axisLine={false} tick={axis} />
                <Tooltip
                  isAnimationActive={false}
                  cursor={{ stroke: 'var(--color-edge)' }}
                  content={({ active, payload }) => {
                    const point = payload?.[0]?.payload as ChartPoint | undefined
                    if (!active || !point || (point.latency === null && point.failed === null)) return null
                    return (
                      <div className="figures rounded-md border border-line bg-raised px-3 py-2 text-xs">
                        <p className="text-soft">{f.shortDateTime(point.time)}</p>
                        {point.latency !== null && <p>{f.ms(point.latency)}</p>}
                        {point.down > 0 && <p>{`${t.detail.failures}: ${point.down}`}</p>}
                      </div>
                    )
                  }}
                />
                <Line dataKey="latency" type="linear" stroke="var(--color-ink)" strokeWidth={points.length > 400 ? 1.25 : 2} dot={points.length < 3 ? { r: 4, fill: 'var(--color-ink)' } : false} activeDot={{ r: 4 }} isAnimationActive={false} />
                <Scatter dataKey="failed" shape={<FailureMark />} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </QueryState>
      </div>
      {points.some((point) => point.failed !== null) && (
        <p className="mt-3 flex items-center gap-2 text-[13px] text-soft">
          <svg width="10" height="9" viewBox="0 0 10 9" aria-hidden><path d="M0 0h10L5 9z" fill="var(--color-down)" /></svg>
          {t.detail.failures}
        </p>
      )}
    </section>
  )
}
