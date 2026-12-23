import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Link, Route, Routes, useLocation } from 'react-router'
import { Shell } from './components/Shell.tsx'
import { Button, buttonClass, Empty } from './components/ui.tsx'
import { useI18n } from './i18n/index.tsx'
import { AuthPage } from './pages/AuthPage.tsx'
import { MonitorsPage } from './pages/MonitorsPage.tsx'

const MonitorPage = lazy(() => import('./pages/MonitorPage.tsx'))
const IncidentsPage = lazy(() => import('./pages/IncidentsPage.tsx'))
const StatusPagesPage = lazy(() => import('./pages/StatusPagesPage.tsx'))
const AccountPage = lazy(() => import('./pages/AccountPage.tsx'))
const PublicStatusPage = lazy(() => import('./pages/PublicStatusPage.tsx'))

function Crash() {
  const { t } = useI18n()
  return (
    <div className="p-6">
      <Empty title={t.codes.UNKNOWN!}>
        <Button onClick={() => location.reload()}>{t.common.retry}</Button>
      </Empty>
    </div>
  )
}

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    return this.state.failed ? <Crash /> : this.props.children
  }
}

export function NotFound() {
  const { t } = useI18n()
  return (
    <div className="mx-auto max-w-3xl px-4 py-24">
      <title>{`${t.common.notFound} | Hum`}</title>
      <Empty title={t.common.notFound} heading="h1" broken>
        <Link to="/" className={buttonClass()}>{t.common.backHome}</Link>
      </Empty>
    </div>
  )
}

export function App() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return (
    <ErrorBoundary key={pathname}>
      <Suspense>
        <Routes>
          <Route path="/login" element={<AuthPage mode="login" key="login" />} />
          <Route path="/register" element={<AuthPage mode="register" key="register" />} />
          <Route path="/s/:slug" element={<PublicStatusPage />} />
          <Route element={<Shell />}>
            <Route index element={<MonitorsPage />} />
            <Route path="/monitors/:id" element={<MonitorPage />} />
            <Route path="/incidents" element={<IncidentsPage />} />
            <Route path="/status-pages" element={<StatusPagesPage />} />
            <Route path="/account" element={<AccountPage />} />
          </Route>
          <Route path="*" element={<main><NotFound /></main>} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  )
}
