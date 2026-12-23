import { expect, it } from 'vitest'
import { overallState } from './Strings.tsx'

it('sums up many sites in one state', () => {
  expect(overallState(['UP', 'DOWN', 'PENDING'])).toBe('DOWN')
  expect(overallState(['UP', 'PENDING'])).toBe('PENDING')
  expect(overallState(['UP', 'PAUSED'])).toBe('UP')
  expect(overallState(['PAUSED'])).toBe('PAUSED')
  expect(overallState([])).toBe('PENDING')
})
