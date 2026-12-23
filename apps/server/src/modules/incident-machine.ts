export const FAILURES_TO_OPEN = 2
export const SUCCESSES_TO_CLOSE = 2

export interface Streak {
  state: 'PENDING' | 'UP' | 'DOWN'
  stateSince: Date | null
  consecutiveFailures: number
  consecutiveSuccesses: number
  /** Time of the first check in the current run of equal results. */
  streakStartedAt: Date | null
}

export interface Transition { next: Streak; incident: 'open' | 'resolve' | null }

export function advance(current: Streak, ok: boolean, at: Date): Transition {
  const run = ok ? current.consecutiveSuccesses : current.consecutiveFailures
  const streakStartedAt = run > 0 && current.streakStartedAt ? current.streakStartedAt : at
  const next: Streak = {
    ...current,
    consecutiveSuccesses: ok ? run + 1 : 0,
    consecutiveFailures: ok ? 0 : run + 1,
    streakStartedAt,
  }
  const moveTo = (state: 'UP' | 'DOWN') => Object.assign(next, { state, stateSince: streakStartedAt })

  if (ok && current.state === 'PENDING') {
    moveTo('UP')
    return { next, incident: null }
  }
  if (ok && current.state === 'DOWN' && next.consecutiveSuccesses >= SUCCESSES_TO_CLOSE) {
    moveTo('UP')
    return { next, incident: 'resolve' }
  }
  if (!ok && current.state !== 'DOWN' && next.consecutiveFailures >= FAILURES_TO_OPEN) {
    moveTo('DOWN')
    return { next, incident: 'open' }
  }
  return { next, incident: null }
}
