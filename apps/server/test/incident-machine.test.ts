import { expect, it } from 'vitest'
import { advance, type Streak } from '../src/modules/incident-machine.ts'

const fresh: Streak = { state: 'PENDING', stateSince: null, consecutiveFailures: 0, consecutiveSuccesses: 0, streakStartedAt: null }

/** '+' is a success and '-' a failure, one per minute. Returns the visited states and incident events. */
function play(results: string, streak = fresh) {
  const events: string[] = []
  const states = [...results].map((result, minute) => {
    const step = advance(streak, result === '+', new Date(minute * 60_000))
    streak = step.next
    if (step.incident) events.push(`${step.incident}@${streak.stateSince!.getTime() / 60_000}`)
    return streak.state
  })
  return { states, events }
}

it('goes up on the first success', () => expect(play('+')).toEqual({ states: ['UP'], events: [] }))
it('ignores an isolated failure', () => expect(play('+-+-+').events).toEqual([]))
it('opens after two failures, dated at the first', () => expect(play('+--').events).toEqual(['open@1']))
it('opens for a monitor that never worked', () => expect(play('--')).toEqual({ states: ['PENDING', 'DOWN'], events: ['open@0'] }))
it('opens only once', () => expect(play('+-----').events).toEqual(['open@1']))
it('closes after two successes, dated at the first', () => expect(play('+--++').events).toEqual(['open@1', 'resolve@3']))
it('stays down while flapping', () => expect(play('+--+-+-++').events).toEqual(['open@1', 'resolve@7']))
