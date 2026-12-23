import { useMutation, useQuery } from '@tanstack/react-query'
import { Activity, CircleUser, LogOut, Menu, PanelsTopLeft, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router'
import type { SystemStatusDto, UserDto } from '@statusly/shared'
import { useI18n } from '../i18n/index.tsx'
import { api, endSession, useMe } from '../lib/api.ts'
import { Logo } from './status.tsx'
import { QueryState } from './ui.tsx'

const rowClass =
  'flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-sm text-soft transition-colors hover:text-ink aria-[current=page]:bg-raised aria-[current=page]:text-ink'
const icon = { size: 18, strokeWidth: 1.5, 'aria-hidden': true } as const

function WorkerNotice() {
  const { t } = useI18n()
  const { data } = useQuery({ queryKey: ['system'], queryFn: () => api<SystemStatusDto>('GET', '/system/status'), refetchInterval: 30_000 })
  if (!data || data.workerHealthy) return null
  return (
    <p role="status" className="mb-6 flex items-start gap-2.5 rounded-xl border border-warn/40 px-4 py-3 text-sm">
      <TriangleAlert {...icon} className="mt-0.5 shrink-0 text-warn" />
      {t.monitors.workerDown}
    </p>
  )
}

function Sidebar({ user }: { user: UserDto }) {
  const { t } = useI18n()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [pathname])
  const logout = useMutation({ mutationFn: () => api('POST', '/auth/logout'), onSuccess: endSession })

  return (
    <header className="border-line max-lg:border-b lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-60 lg:flex-col lg:border-r">
      <div className="flex h-16 items-center justify-between px-4 sm:px-6 lg:px-6">
        <Link to="/" className="rounded"><Logo /></Link>
        <button type="button" aria-expanded={open} aria-controls="nav" aria-label={t.common.menu} onClick={() => setOpen(!open)} className="grid size-10 place-items-center rounded-lg text-soft hover:bg-raised lg:hidden">
          <Menu {...icon} />
        </button>
      </div>
      <nav id="nav" className={`flex-1 flex-col px-3 pb-4 lg:flex ${open ? 'flex' : 'hidden'}`}>
        <div className="space-y-0.5">
          <Link to="/" className={rowClass} aria-current={pathname === '/' || pathname.startsWith('/monitors') ? 'page' : undefined}>
            <Activity {...icon} />{t.nav.monitors}
          </Link>
          <NavLink to="/incidents" className={rowClass}><TriangleAlert {...icon} />{t.nav.incidents}</NavLink>
          <NavLink to="/status-pages" className={rowClass}><PanelsTopLeft {...icon} />{t.nav.pages}</NavLink>
        </div>
        <div className="mt-6 space-y-0.5 lg:mt-auto">
          <NavLink to="/account" className={rowClass}>
            <CircleUser {...icon} />
            <span className="truncate">{user.name}</span>
          </NavLink>
          <button type="button" className={rowClass} onClick={() => logout.mutate()} disabled={logout.isPending}><LogOut {...icon} />{t.nav.logout}</button>
        </div>
      </nav>
    </header>
  )
}

export function Shell() {
  const { t, setLocale } = useI18n()
  const me = useMe()
  const saved = me.data?.locale
  useEffect(() => {
    if (saved) setLocale(saved)
  }, [saved, setLocale])

  if (me.data === null) return <Navigate to="/login" replace />
  return (
    <QueryState query={me}>
      <a href="#main" className="sr-only rounded-lg bg-ink px-4 py-2 text-ground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20">{t.common.skip}</a>
      <Sidebar user={me.data!} />
      <main id="main" tabIndex={-1} className="px-4 py-8 outline-none sm:px-6 lg:ml-60 lg:px-10">
        <div className="mx-auto max-w-6xl">
          <WorkerNotice />
          <Outlet />
        </div>
      </main>
    </QueryState>
  )
}
