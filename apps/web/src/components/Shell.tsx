import { useMutation, useQuery } from '@tanstack/react-query'
import { Eye, Menu, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router'
import type { SystemStatusDto, UserDto } from '@hum/shared'
import { useI18n } from '../i18n/index.tsx'
import { api, endSession, useMe } from '../lib/api.ts'
import { Logo } from './status.tsx'
import { ThemeToggle } from './ThemeToggle.tsx'
import { linkClass, QueryState } from './ui.tsx'

const rowClass =
  'flex h-10 items-center rounded-control px-3 text-[15px] text-soft transition-colors hover:bg-raised hover:text-ink aria-[current=page]:bg-ink aria-[current=page]:text-surface'
const icon = { size: 18, strokeWidth: 1.5, 'aria-hidden': true } as const

function WorkerNotice() {
  const { t } = useI18n()
  const { data } = useQuery({ queryKey: ['system'], queryFn: () => api<SystemStatusDto>('GET', '/system/status'), refetchInterval: 30_000 })
  if (!data || data.workerHealthy) return null
  return (
    <p role="status" className="mb-6 flex items-start gap-2.5 rounded-plate bg-surface px-4 py-3 text-sm">
      <TriangleAlert {...icon} className="mt-0.5 shrink-0 text-warn" />
      {t.monitors.workerDown}
    </p>
  )
}

function DemoNotice() {
  const { t } = useI18n()
  return (
    <p className="mb-6 flex items-start gap-2.5 rounded-plate bg-surface px-4 py-3 text-sm">
      <Eye {...icon} className="mt-0.5 shrink-0 text-soft" />
      <span>{t.auth.demoNotice} <Link to="/register" className={linkClass}>{t.auth.toRegister}</Link></span>
    </p>
  )
}

function TopBar({ user }: { user: UserDto }) {
  const { t } = useI18n()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [pathname])
  const logout = useMutation({ mutationFn: () => api('POST', '/auth/logout'), onSuccess: endSession })

  return (
    <header className="mx-auto max-w-7xl px-4 flex flex-wrap items-center sm:px-6 lg:h-20">
      <Link to="/" className="mr-auto flex h-16 items-center rounded-control lg:mr-8"><Logo /></Link>
      <ThemeToggle className="lg:order-1" />
      <button type="button" aria-expanded={open} aria-controls="nav" aria-label={t.common.menu} onClick={() => setOpen(!open)} className="grid size-10 place-items-center rounded-control text-ink hover:bg-raised lg:hidden">
        <Menu {...icon} />
      </button>
      <nav id="nav" className={`flex-col gap-1 pb-4 max-lg:w-full lg:flex lg:flex-1 lg:flex-row lg:pb-0 ${open ? 'flex' : 'hidden'}`}>
        <Link to="/" className={rowClass} aria-current={pathname === '/' || pathname.startsWith('/monitors') ? 'page' : undefined}>{t.nav.monitors}</Link>
        <NavLink to="/incidents" className={rowClass}>{t.nav.incidents}</NavLink>
        <NavLink to="/status-pages" className={rowClass}>{t.nav.pages}</NavLink>
        <NavLink to="/account" className={`${rowClass} lg:ml-auto`}><span className="max-w-48 truncate">{user.name}</span></NavLink>
        <button type="button" className={rowClass} onClick={() => logout.mutate()} disabled={logout.isPending}>{t.nav.logout}</button>
      </nav>
    </header>
  )
}

export function Shell() {
  const { t, setLocale } = useI18n()
  const me = useMe()
  // Visitors share the demo user, so each one keeps the language of their own browser.
  const saved = me.data?.demo ? undefined : me.data?.locale
  useEffect(() => {
    if (saved) setLocale(saved)
  }, [saved, setLocale])

  if (me.data === null) return <Navigate to="/login" replace />
  return (
    <QueryState query={me}>
      <a href="#main" className="sr-only rounded-control bg-ink px-4 py-2 text-surface focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20">{t.common.skip}</a>
      <TopBar user={me.data!} />
      <main id="main" tabIndex={-1} className="mx-auto max-w-7xl px-4 pt-4 pb-20 outline-none sm:px-6">
        {me.data?.demo ? <DemoNotice /> : <WorkerNotice />}
        <Outlet />
      </main>
    </QueryState>
  )
}
