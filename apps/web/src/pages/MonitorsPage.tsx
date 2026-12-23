import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import type { MonitorState, MonitorSummaryDto } from '@statusly/shared'
import { HeartbeatStrip } from '../components/HeartbeatStrip.tsx'
import { MonitorForm } from '../components/MonitorForm.tsx'
import { StatusLabel, StatusMark } from '../components/status.tsx'
import { Button, Empty, PageHeader, QueryState } from '../components/ui.tsx'
import { useI18n } from '../i18n/index.tsx'
import { useMonitors } from '../lib/api.ts'

const ORDER: MonitorState[] = ['DOWN', 'UP', 'PENDING', 'PAUSED']

function MonitorCard({ monitor }: { monitor: MonitorSummaryDto }) {
  const { t, f } = useI18n()
  const { state } = monitor
  return (
    <li className={`panel relative p-5 transition-colors hover:border-edge ${state === 'DOWN' ? 'border-down/50' : ''}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="truncate font-medium">
            {/* The link covers the card, so the whole surface is clickable with one accessible name. */}
            <Link to={`/monitors/${monitor.id}`} className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ink">
              {monitor.name}
            </Link>
          </h2>
          <p className="truncate text-[13px] text-muted">{monitor.url.replace(/^https?:\/\/|\/$/g, '')}</p>
        </div>
        <div className="shrink-0 text-right">
          <StatusLabel state={state} />
          <p className="text-[13px] text-muted">
            {monitor.stateSince && t.monitors.since(f.duration(monitor.stateSince))}
          </p>
        </div>
      </div>
      <div className="relative z-10 mt-5">
        <HeartbeatStrip monitor={monitor} />
      </div>
      <dl className="mt-4 flex justify-between gap-6 text-[13px]">
        <div className="flex gap-2">
          <dt className={state !== 'PAUSED' && monitor.lastError ? 'sr-only' : 'text-muted'}>{t.monitors.response}</dt>
          {state !== 'PAUSED' && monitor.lastError ? (
            <dd>
              {t.error[monitor.lastError]}
              {monitor.lastStatusCode !== null && <span className="figures"> {monitor.lastStatusCode}</span>}
            </dd>
          ) : (
            <dd className="figures">{f.ms(state === 'UP' ? monitor.lastLatencyMs : null)}</dd>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          <dt className="text-muted">{t.monitors.uptime7}</dt>
          <dd className="figures">{f.uptime(monitor.uptime['7d'].uptime)}</dd>
        </div>
      </dl>
    </li>
  )
}

export function MonitorsPage() {
  const { t } = useI18n()
  const query = useMonitors()
  const [adding, setAdding] = useState(false)
  const groups = Map.groupBy(query.data ?? [], (monitor) => monitor.state)
  const add = (
    <Button variant="primary" onClick={() => setAdding(true)}>
      <Plus size={18} strokeWidth={1.5} aria-hidden />
      {t.monitors.add}
    </Button>
  )
  return (
    <>
      <title>{`${t.monitors.title} | Statusly`}</title>
      <PageHeader title={t.monitors.title}>{!!query.data?.length && add}</PageHeader>
      <QueryState query={query}>
        {query.data?.length === 0 ? (
          <Empty title={t.monitors.emptyTitle} text={t.monitors.emptyText}>{add}</Empty>
        ) : (
          <>
            <ul className="mb-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-soft">
              {ORDER.filter((state) => groups.has(state)).map((state) => (
                <li key={state} className="flex items-center gap-2">
                  <StatusMark state={state} />
                  <span><span className="figures text-ink">{groups.get(state)!.length}</span> {t.monitors.count[state](groups.get(state)!.length)}</span>
                </li>
              ))}
            </ul>
            <ul className="grid gap-4 xl:grid-cols-2">
              {ORDER.flatMap((state) => groups.get(state) ?? []).map((monitor) => <MonitorCard key={monitor.id} monitor={monitor} />)}
            </ul>
          </>
        )}
      </QueryState>
      {adding && <MonitorForm onClose={() => setAdding(false)} />}
    </>
  )
}
