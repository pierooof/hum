import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router'
import type { PublicStatusPageDto } from '@hum/shared'
import { Logo, StatusLabel } from '../components/status.tsx'
import { overallState, Plate, Strings } from '../components/Strings.tsx'
import { ThemeToggle } from '../components/ThemeToggle.tsx'
import { Empty, LanguageSelect, QueryState } from '../components/ui.tsx'
import { useI18n } from '../i18n/index.tsx'
import { api, ApiFailure } from '../lib/api.ts'
import { useWidth } from '../lib/use-width.ts'

type Service = PublicStatusPageDto['monitors'][number]

function DayBars({ service }: { service: Service }) {
  const { t, f } = useI18n()
  const [active, setActive] = useState<number | null>(null)
  const [ref, width] = useWidth<HTMLDivElement>()
  // A phone shows half the period rather than hairline bars.
  const days = service.days.slice(width < 480 ? -45 : -90)
  const day = active === null ? undefined : days[active]
  return (
    <div ref={ref}>
      <svg
        role="img"
        aria-label={`${t.publicPage.chart(service.name)}: ${f.uptime(service.uptime90d)}`}
        viewBox={`0 0 ${days.length * 10} 36`}
        preserveAspectRatio="none"
        className="block h-9 w-full"
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          setActive(Math.min(days.length - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * days.length))))
        }}
        onPointerLeave={() => setActive(null)}
      >
        <rect width={days.length * 10} height={36} fill="transparent" />
        {days.map(({ date, uptime }, index) => {
          const opacity = active === null || active === index ? 1 : 0.45
          const x = index * 10 + 2
          if (uptime === null) return <rect key={date} x={x} y={34} width={6} height={2} className="fill-edge" />
          if (uptime === 100) return <rect key={date} x={x} y={0} width={6} height={36} className="fill-up" opacity={opacity} />
          // Broken bar, as in the heartbeat strip: the wider the gap, the worse the day.
          const gap = uptime >= 99 ? 4 : uptime >= 95 ? 8 : 14
          return (
            <g key={date} className={uptime >= 95 ? 'fill-warn' : 'fill-down'} opacity={opacity}>
              <rect x={x} y={0} width={6} height={18 - gap / 2} />
              <rect x={x} y={18 + gap / 2} width={6} height={18 - gap / 2} />
            </g>
          )
        })}
      </svg>
      <p className="figures mt-2 flex justify-between text-xs text-muted">
        {day ? (
          <span className="text-soft">{`${f.utcDay(day.date)}  ${day.uptime === null ? t.common.noData : f.uptime(day.uptime)}`}</span>
        ) : (
          <>
            <span>{t.publicPage.daysAgo(days.length)}</span>
            <span>{t.publicPage.today}</span>
          </>
        )}
      </p>
    </div>
  )
}

function Verdict({ page, pluck }: { page: PublicStatusPageDto; pluck: number }) {
  const { t, f } = useI18n()
  const states = page.monitors.map((monitor) => monitor.state)
  const state = overallState(states)
  const down = states.filter((each) => each === 'DOWN').length
  const text = { UP: t.publicPage.allUp, DOWN: t.publicPage.someDown(down), PENDING: t.publicPage.waiting, PAUSED: t.state.PAUSED }
  return (
    <Plate state={state}>
      <div className="px-5 pt-6 sm:px-8 sm:pt-8">
        <p className="display text-[40px] leading-[1.05] sm:text-6xl">{text[state]}</p>
        {page.description && <p className="mt-4 max-w-xl text-soft">{page.description}</p>}
      </div>
      <div className="py-8"><Strings strings={states.map((each) => ({ state: each, latencyMs: null }))} pluck={pluck} className={states.length > 3 ? 'h-6' : 'h-12'} /></div>
      <p className="px-5 pb-6 text-sm text-soft sm:px-8">{t.publicPage.updated(f.shortDateTime(page.updatedAt))}</p>
    </Plate>
  )
}

export default function PublicStatusPage() {
  const { t, f } = useI18n()
  const { slug = '' } = useParams()
  const query = useQuery({
    queryKey: ['public', slug],
    queryFn: () => api<PublicStatusPageDto>('GET', `/public/status-pages/${encodeURIComponent(slug)}`),
    refetchInterval: 60_000,
  })
  const page = query.data
  const missing = query.error instanceof ApiFailure && query.error.status === 404
  return (
    <div className="mx-auto flex min-h-dvh max-w-4xl flex-col px-4 sm:px-6">
      <title>{page?.title ?? 'Hum'}</title>
      <header className="flex min-h-20 items-center justify-between gap-4">
        <h1 className="display text-xl">{page?.title ?? 'Hum'}</h1>
        <div className="flex shrink-0 items-center gap-2"><LanguageSelect /><ThemeToggle /></div>
      </header>
      <main className="flex-1 pb-16">
        {missing ? (
          <Empty title={t.publicPage.missing} broken />
        ) : (
          <QueryState query={query}>
            {page && (
              <>
                {page.monitors.length === 0 ? (
                  <Empty title={t.publicPage.empty} text={page.description} />
                ) : (
                  <>
                  <Verdict page={page} pluck={query.dataUpdatedAt} />
                  <ul className="panel mt-4 divide-y divide-line">
                    {page.monitors.map((service, index) => (
                      <li key={index} className="p-5 sm:p-6">
                        <div className="mb-4 flex items-baseline justify-between gap-4">
                          <h2 className="min-w-0 truncate text-lg font-semibold">{service.name}</h2>
                          <div className="flex shrink-0 items-baseline gap-4">
                            <span className="figures text-sm text-soft">{f.uptime(service.uptime90d)}</span>
                            <StatusLabel state={service.state} />
                          </div>
                        </div>
                        <DayBars service={service} />
                      </li>
                    ))}
                  </ul>
                  </>
                )}
                <h2 className="display mt-12 mb-4 text-2xl">{t.publicPage.history}</h2>
                {page.incidents.length === 0 && <p className="text-soft">{t.publicPage.noIncidents}</p>}
                <ol className="divide-y divide-line border-y border-line empty:hidden">
                  {page.incidents.map((incident, index) => (
                    <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-4">
                      <p>
                        <span className="font-medium">{incident.monitorName}</span>
                        <span className="text-soft">{`: ${t.error[incident.cause]}`}</span>
                      </p>
                      <p className="text-sm text-soft">
                        <span className="figures">{f.shortDateTime(incident.startedAt)}</span>
                        {`  ·  ${incident.resolvedAt ? t.incidents.lasted(f.duration(incident.startedAt, incident.resolvedAt)) : t.incidents.ongoing}`}
                      </p>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </QueryState>
        )}
      </main>
      <footer className="flex items-center gap-3 border-t border-line py-6 text-sm text-muted">
        <Logo />
        <span className="sr-only">{t.publicPage.poweredBy}</span>
      </footer>
    </div>
  )
}
