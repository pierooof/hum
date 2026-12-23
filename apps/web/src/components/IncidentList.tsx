import { useInfiniteQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { IncidentDto, Page } from '@statusly/shared'
import { useI18n } from '../i18n/index.tsx'
import { api } from '../lib/api.ts'
import { StatusMark } from './status.tsx'
import { Button, QueryState } from './ui.tsx'

export function useIncidents(monitorId?: string) {
  return useInfiniteQuery({
    queryKey: ['incidents', monitorId ?? 'all'],
    queryFn: ({ pageParam }) =>
      api<Page<IncidentDto>>('GET', `/incidents?limit=30${monitorId ? `&monitorId=${monitorId}` : ''}${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: 30_000,
  })
}

export function IncidentTimeline({ query, empty, showMonitor = false }: { query: ReturnType<typeof useIncidents>; empty: ReactNode; showMonitor?: boolean }) {
  const { t, f } = useI18n()
  const incidents = query.data?.pages.flatMap((page) => page.items) ?? []
  const open = incidents.filter((incident) => !incident.resolvedAt)
  const days = Map.groupBy(incidents.filter((incident) => incident.resolvedAt), (incident) => f.longDay(incident.startedAt))
  const groups: [string, IncidentDto[]][] = [...(open.length ? [[t.incidents.ongoing, open] as [string, IncidentDto[]]] : []), ...days]

  return (
    <QueryState query={query}>
      {incidents.length === 0 && empty}
      <div className="space-y-8">
        {groups.map(([heading, items]) => (
          <section key={heading}>
            <h3 className="mb-3 text-sm text-muted first-letter:uppercase">{heading}</h3>
            <ol className="ml-1.5 border-l border-edge">
              {items.map((incident) => (
                <li key={incident.id} className="relative pb-5 pl-6 last:pb-0">
                  <span className="absolute top-1.25 -left-1.5 rounded-full bg-ground">
                    <StatusMark state={incident.resolvedAt ? 'UP' : 'DOWN'} />
                  </span>
                  <p className="font-medium">
                    {showMonitor && (
                      <>
                        <Link to={`/monitors/${incident.monitorId}`} className="underline decoration-edge underline-offset-4 transition-colors hover:decoration-ink">
                          {incident.monitorName}
                        </Link>
                        {': '}
                      </>
                    )}
                    {t.error[incident.cause]}
                    {incident.statusCode !== null && <span className="figures text-soft"> {incident.statusCode}</span>}
                  </p>
                  <p className="mt-0.5 text-sm text-soft">
                    <span className="figures">{f.shortDateTime(incident.startedAt)}</span>
                    {'  ·  '}
                    {incident.resolvedAt
                      ? `${t.incidents.lasted(f.duration(incident.startedAt, incident.resolvedAt))}  ·  ${t.incidents.resolution[incident.resolution ?? 'RECOVERED']}`
                      : t.monitors.since(f.duration(incident.startedAt))}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      {query.hasNextPage && (
        <Button className="mt-6" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>{t.common.loadMore}</Button>
      )}
    </QueryState>
  )
}
