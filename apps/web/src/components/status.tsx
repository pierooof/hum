import type { MonitorState } from '@hum/shared'
import { useI18n } from '../i18n/index.tsx'

const inks: Record<MonitorState, string> = { UP: 'text-up', DOWN: 'text-down', PENDING: 'text-muted', PAUSED: 'text-muted' }

/** Each state has its own shape, so it reads without colour. */
export function StatusMark({ state, size = 12 }: { state: MonitorState; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" className={`shrink-0 ${inks[state]}`} fill="currentColor" aria-hidden>
      {state === 'UP' && <circle cx="6" cy="6" r="4.5" />}
      {state === 'DOWN' && <path d="M1 1.5h10L6 11z" />}
      {state === 'PENDING' && <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.5 2" />}
      {state === 'PAUSED' && <path d="M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z" />}
    </svg>
  )
}

export function StatusLabel({ state }: { state: MonitorState }) {
  const { t } = useI18n()
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm font-medium">
      <StatusMark state={state} />
      {t.state[state]}
    </span>
  )
}

export function Logo() {
  return (
    <span className="inline-flex items-center display gap-2.5 text-xl">
      <svg width="28" height="14" viewBox="0 0 28 14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path d="M1 7C5.4-1 9.6-1 14 7S22.6 15 27 7" />
        <path d="M1 7C5.4 15 9.6 15 14 7S22.6-1 27 7" />
      </svg>
      Hum
    </span>
  )
}
