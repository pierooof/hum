import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import type { CheckDto, MonitorSummaryDto, Page, UptimeDto } from '@hum/shared'
import { NotFound } from '../app.tsx'
import { HeartbeatStrip } from '../components/HeartbeatStrip.tsx'
import { IncidentTimeline, useIncidents } from '../components/IncidentList.tsx'
import { LatencyChart } from '../components/LatencyChart.tsx'
import { MonitorForm } from '../components/MonitorForm.tsx'
import { StatusLabel, StatusMark } from '../components/status.tsx'
import { Plate, Strings } from '../components/Strings.tsx'
import { Button, ConfirmDelete, FormError, QueryState } from '../components/ui.tsx'
import { useI18n } from '../i18n/index.tsx'
import { api, ApiFailure, useMonitor } from '../lib/api.ts'

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="border-t border-line px-5 py-5 odd:border-r sm:px-8 xl:not-last:border-r">
      <dt className="text-sm text-soft">{label}</dt>
      <dd>
        <p className="display figures mt-2 text-2xl leading-8 sm:text-[32px] sm:leading-10">{value}</p>
        <p className="mt-1 text-sm leading-5 text-muted">{note}</p>
      </dd>
    </div>
  )
}

function Stats({ monitor }: { monitor: MonitorSummaryDto }) {
  const { t, f } = useI18n()
  const uptime = (label: string, data: UptimeDto) => (
    <Stat label={label} value={f.uptime(data.uptime)} note={data.checks ? t.detail.coverage(f.share(data.coverage), f.number(data.checks)) : t.common.noData} />
  )
  return (
    <dl className="grid grid-cols-2 xl:grid-cols-4">
      {uptime(t.detail.today, monitor.uptime.today)}
      {uptime(t.detail.days7, monitor.uptime['7d'])}
      {uptime(t.detail.days30, monitor.uptime['30d'])}
      <Stat label={t.detail.average} value={f.ms(monitor.uptime['7d'].avgLatencyMs)} note={t.detail.averageHint} />
    </dl>
  )
}

function History({ id }: { id: string }) {
  const { t, f } = useI18n()
  const query = useInfiniteQuery({
    queryKey: ['monitors', id, 'checks'],
    queryFn: ({ pageParam }) => api<Page<CheckDto>>('GET', `/monitors/${id}/checks?limit=15${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: 15_000,
  })
  const checks = query.data?.pages.flatMap((page) => page.items) ?? []
  return (
    <section className="panel p-5 sm:p-6" aria-labelledby="history-title">
      <h2 id="history-title" className="mb-3 display text-xl">{t.detail.history}</h2>
      <QueryState query={query}>
        {checks.length === 0 ? (
          <p className="text-soft">{t.monitors.stripEmpty}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-sm text-muted">
              <tr className="border-b border-line [&>th]:py-2 [&>th]:pr-3 [&>th]:font-normal">
                <th scope="col">{t.detail.time}</th>
                <th scope="col">{t.detail.result}</th>
                <th scope="col" className="text-right max-sm:hidden">{t.detail.code}</th>
                <th scope="col" className="pr-0! text-right">{t.monitors.response}</th>
              </tr>
            </thead>
            <tbody>
              {checks.map((check) => (
                <tr key={check.id} className="border-b border-line last:border-0 [&>td]:py-2.5 [&>td]:pr-3">
                  <td className="figures whitespace-nowrap text-sm text-soft">{f.dateTime(check.at)}</td>
                  <td>
                    <span className="inline-flex items-center gap-2">
                      <StatusMark state={check.ok ? 'UP' : 'DOWN'} size={10} />
                      <span>
                        {check.error ? t.error[check.error] : t.detail.ok}
                        {check.trigger === 'MANUAL' && <span className="text-muted"> ({t.detail.manual.toLowerCase()})</span>}
                      </span>
                    </span>
                  </td>
                  <td className="figures text-right text-sm max-sm:hidden">{check.statusCode ?? '–'}</td>
                  <td className="figures pr-0! text-right text-sm whitespace-nowrap">{f.ms(check.latencyMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {query.hasNextPage && (
          <Button className="mt-4" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>{t.common.loadMore}</Button>
        )}
      </QueryState>
    </section>
  )
}

export default function MonitorPage() {
  const { t, f } = useI18n()
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const client = useQueryClient()
  const query = useMonitor(id)
  const incidents = useIncidents(id)
  const [dialog, setDialog] = useState<'edit' | 'delete' | null>(null)
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['monitors'] }), client.invalidateQueries({ queryKey: ['incidents'] })])

  const toggle = useMutation({ mutationFn: (enabled: boolean) => api('PATCH', `/monitors/${id}`, { enabled }), onSuccess: refresh })
  const check = useMutation({
    mutationFn: () => api('POST', `/monitors/${id}/checks`),
    // The job runs in the worker; look again once it has had time to finish.
    onSuccess: () => void setTimeout(refresh, 2500),
  })
  const remove = useMutation({
    mutationFn: () => api('DELETE', `/monitors/${id}`),
    onSuccess: async () => {
      await navigate('/')
      client.removeQueries({ queryKey: ['monitors', id] })
      await refresh()
    },
  })

  if (query.error instanceof ApiFailure && query.error.status === 404 && !remove.isSuccess) return <NotFound />
  const monitor = query.data
  return (
    <QueryState query={query}>
      {monitor && (
        <div className="space-y-4">
          <title>{`${monitor.name} | Hum`}</title>
          <Plate state={monitor.state}>
            <div className="p-5 pb-0 sm:p-8 sm:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
                <p className="flex flex-wrap items-center gap-x-3">
                  <StatusLabel state={monitor.state} />
                  {monitor.stateSince && <span className="text-sm text-soft">{t.monitors.since(f.duration(monitor.stateSince))}</span>}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" onClick={() => check.mutate()} disabled={check.isPending || !monitor.enabled}>{t.detail.checkNow}</Button>
                  <Button onClick={() => toggle.mutate(!monitor.enabled)} disabled={toggle.isPending}>{monitor.enabled ? t.detail.pause : t.detail.resume}</Button>
                  <Button onClick={() => setDialog('edit')}>{t.common.edit}</Button>
                  <Button onClick={() => setDialog('delete')}>{t.common.remove}</Button>
                </div>
              </div>
              <h1 className="display mt-6 text-[40px] leading-[1.05] break-words sm:text-6xl">{monitor.name}</h1>
              <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-soft">
                <a href={monitor.url} target="_blank" rel="noreferrer" className="max-w-full truncate underline decoration-edge underline-offset-4 transition-colors hover:decoration-ink">{monitor.url}</a>
                <span>{`${monitor.method} ${t.detail.every(t.form.minutes(monitor.intervalSeconds / 60))}`}</span>
                <span>{monitor.lastCheckedAt ? t.detail.lastCheck(f.ago(monitor.lastCheckedAt)) : t.detail.never}</span>
              </div>
              <div role="status" className="mt-3 empty:hidden">
                {check.isSuccess && <p className="text-sm">{t.detail.queued}</p>}
                <FormError error={check.error ?? toggle.error} />
              </div>
            </div>
            <div className="py-8"><Strings strings={[{ state: monitor.state, latencyMs: monitor.lastLatencyMs }]} pluck={query.dataUpdatedAt} className="h-20 sm:h-28" /></div>
            <Stats monitor={monitor} />
          </Plate>

          <section className="panel p-5 sm:p-6" aria-labelledby="recent-title">
            <div className="mb-6 flex flex-wrap justify-between gap-x-4">
              <h2 id="recent-title" className="display text-xl">{t.detail.recent}</h2>
              <p className="text-sm text-muted">{t.detail.recentHint}</p>
            </div>
            <HeartbeatStrip monitor={monitor} height={72} incidents={incidents.data?.pages.flatMap((page) => page.items) ?? []} />
          </section>

          <LatencyChart monitor={monitor} />

          <div className="grid items-start gap-4 xl:grid-cols-[3fr_2fr]">
            <History id={id} />
            <section className="panel p-5 sm:p-6" aria-labelledby="incidents-title">
              <h2 id="incidents-title" className="mb-4 display text-xl">{t.detail.incidents}</h2>
              <IncidentTimeline query={incidents} empty={<p className="text-soft">{t.detail.noIncidents}</p>} />
            </section>
          </div>
          {dialog === 'edit' && <MonitorForm monitor={monitor} onClose={() => setDialog(null)} />}
          {dialog === 'delete' && (
            <ConfirmDelete title={t.detail.deleteTitle} text={t.detail.deleteText(monitor.name)} pending={remove.isPending} error={remove.error} onConfirm={() => remove.mutate()} onClose={() => setDialog(null)} />
          )}
        </div>
      )}
    </QueryState>
  )
}
