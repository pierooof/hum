import { IncidentTimeline, useIncidents } from '../components/IncidentList.tsx'
import { Empty, PageHeader } from '../components/ui.tsx'
import { useI18n } from '../i18n/index.tsx'

export default function IncidentsPage() {
  const { t } = useI18n()
  return (
    <>
      <title>{`${t.incidents.title} | Statusly`}</title>
      <PageHeader title={t.incidents.title} />
      <IncidentTimeline showMonitor query={useIncidents()} empty={<Empty title={t.incidents.emptyTitle} text={t.incidents.emptyText} />} />
    </>
  )
}
