import type { BeatDto, SeriesPointDto } from '@statusly/shared'

/** Turns checks into evenly spaced slots; null marks a check that should exist and does not. */
export function toSlots(beats: BeatDto[], intervalSeconds: number, size: number, until: number | null): (BeatDto | null)[] {
  const step = intervalSeconds * 1000
  const slots: (BeatDto | null)[] = []
  const pad = (from: string, to: number) => {
    const missing = Math.min(size, Math.round((to - Date.parse(from)) / step) - 1)
    for (let i = 0; i < missing; i++) slots.push(null)
  }
  beats.forEach((beat, index) => {
    const previous = beats[index - 1]
    if (previous) pad(previous.at, Date.parse(beat.at))
    slots.push(beat)
  })
  const last = beats.at(-1)
  if (last && until !== null) pad(last.at, until)
  return slots.slice(-size)
}

export interface ChartPoint { time: number; latency: number | null; failed: number | null; down: number }

/** Breaks the line where data is missing instead of drawing across the gap. */
export function toChart(points: SeriesPointDto[], stepMs: number): ChartPoint[] {
  const chart: ChartPoint[] = []
  for (const point of points) {
    const time = Date.parse(point.at)
    const previous = chart.at(-1)
    if (previous && time - previous.time > stepMs * 2.5) chart.push({ time: previous.time + stepMs, latency: null, failed: null, down: 0 })
    chart.push({ time, latency: point.latencyMs, failed: point.down > 0 ? 0 : null, down: point.down })
  }
  return chart
}
