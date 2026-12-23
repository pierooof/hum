import { Plus } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { MonitorState, MonitorSummaryDto } from '@hum/shared'
import { HeartbeatStrip } from '../components/HeartbeatStrip.tsx'
import { MonitorForm } from '../components/MonitorForm.tsx'
import { StatusLabel, StatusMark } from '../components/status.tsx'
import { overallState, Plate, Strings } from '../components/Strings.tsx'
import { Button, Empty, PageHeader, QueryState } from '../components/ui.tsx'
import { useI18n } from '../i18n/index.tsx'
import { useMonitors } from '../lib/api.ts'

const ORDER: MonitorState[] = ['DOWN', 'UP', 'PENDING', 'PAUSED']

function MonitorRow({ monitor }: { monitor: MonitorSummaryDto }) {
  const { t, f } = useI18n()
  const { state } = monitor
  const error = state === 'PAUSED' ? null : monitor.lastError
  return (
    <li className="relative grid grid-cols-2 items-center gap-x-6 gap-y-4 p-5 transition-colors first:rounded-t-plate last:rounded-b-plate hover:bg-raised sm:px-6 lg:grid-cols-[minmax(0,15rem)_9rem_minmax(0,1fr)_8rem_5.5rem]">
      <div className="min-w-0">
        <h2 className="truncate text-lg font-semibold">
          {/* The link covers the row, so the whole surface is clickable with one accessible name. */}
          <Link to={`/monitors/${monitor.id}`} className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ink">
            {monitor.name}
          </Link>
        </h2>
        <p className="truncate text-sm text-muted">{monitor.url.replace(/^https?:\/\/|\/$/g, '')}</p>
      </div>
      <div className="max-lg:text-right">
        <StatusLabel state={state} />
        <p className="text-sm text-muted">{monitor.stateSince && t.monitors.since(f.duration(monitor.stateSince))}</p>
      </div>
      <div className="relative z-10 max-lg:col-span-2"><HeartbeatStrip monitor={monitor} /></div>
      <dl className="contents">
        <div className="lg:text-right">
          <dt className="text-sm text-muted">{t.monitors.response}</dt>
          <dd className={error ? 'text-sm leading-6 text-down' : 'figures'}>
            {error ? t.error[error] : f.ms(state === 'UP' ? monitor.lastLatencyMs : null)}
            {error && monitor.lastStatusCode !== null && <span className="figures"> {monitor.lastStatusCode}</span>}
          </dd>
        </div>
        <div className="text-right">
          <dt className="text-sm text-muted">{t.monitors.uptime7}</dt>
          <dd className="figures">{f.uptime(monitor.uptime['7d'].uptime)}</dd>
        </div>
      </dl>
    </li>
  )
}

function Overview({ monitors, pluck, add }: { monitors: MonitorSummaryDto[]; pluck: number; add: ReactNode }) {
  const { t } = useI18n()
  const groups = Map.groupBy(monitors, (monitor) => monitor.state)
  const state = overallState(monitors.map((monitor) => monitor.state))
  const verdict = { UP: t.monitors.allUp, DOWN: t.monitors.down(groups.get('DOWN')?.length ?? 0), PENDING: t.publicPage.waiting, PAUSED: t.monitors.paused }
  return (
    <Plate state={state}>
      <div className="flex flex-wrap items-start justify-between gap-4 p-5 pb-0 sm:p-8 sm:pb-0">
        <h1 className="text-lg font-medium">{t.monitors.title}</h1>
        {add}
      </div>
      <p className="display px-5 pt-6 text-[40px] leading-[1.05] sm:px-8 sm:text-6xl lg:text-7xl">{verdict[state]}</p>
      <div className="py-8 sm:py-10">
        <Strings strings={monitors.map((monitor) => ({ state: monitor.state, latencyMs: monitor.lastLatencyMs }))} pluck={pluck} className={monitors.length > 6 ? 'h-6' : monitors.length > 3 ? 'h-8' : 'h-14'} />
      </div>
      <div className="flex flex-wrap justify-between gap-x-10 gap-y-3 px-5 pb-6 text-sm text-soft sm:px-8">
        <p className="max-w-xl">{t.monitors.legend}</p>
        <ul className="flex flex-wrap gap-x-6 gap-y-1">
          {ORDER.filter((each) => groups.has(each)).map((each) => (
            <li key={each} className="flex items-center gap-2">
              <StatusMark state={each} />
              <span className="figures">{groups.get(each)!.length} {t.monitors.count[each](groups.get(each)!.length)}</span>
            </li>
          ))}
        </ul>
      </div>
    </Plate>
  )
}

export function MonitorsPage() {
  const { t } = useI18n()
  const query = useMonitors()
  const [adding, setAdding] = useState(false)
  const monitors = (query.data ?? []).toSorted((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))
  const add = (
    <Button variant="primary" onClick={() => setAdding(true)}>
      <Plus size={18} strokeWidth={1.5} aria-hidden />
      {t.monitors.add}
    </Button>
  )
  return (
    <>
      <title>{`${t.monitors.title} | Hum`}</title>
      {!monitors.length && <PageHeader title={t.monitors.title} />}
      <QueryState query={query}>
        {monitors.length === 0 ? (
          <Empty title={t.monitors.emptyTitle} text={t.monitors.emptyText}>{add}</Empty>
        ) : (
          <>
            <Overview monitors={monitors} pluck={query.dataUpdatedAt} add={add} />
            <ul className="panel mt-4 divide-y divide-line">
              {monitors.map((monitor) => <MonitorRow key={monitor.id} monitor={monitor} />)}
            </ul>
          </>
        )}
      </QueryState>
      {adding && <MonitorForm onClose={() => setAdding(false)} />}
    </>
  )
}
