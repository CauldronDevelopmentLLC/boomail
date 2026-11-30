import { describe, it, expect } from 'vitest'
import { resetAllowed } from '../server/api/e2e/reset.post.js'

describe('POST /api/e2e/reset guard', () => {
  it('only a dev server on the fake backend may reset', () => {
    expect(resetAllowed(true, 'fake')).toBe(true)
    expect(resetAllowed(false, 'fake')).toBe(false)
    expect(resetAllowed(undefined, 'fake')).toBe(false)
    expect(resetAllowed(true, 'real')).toBe(false)
    expect(resetAllowed(true, undefined)).toBe(false)
  })
  it('a release build (import.meta.dev not true) never resets', () => {
    expect(resetAllowed(undefined, process.env.BOOMAIL_BACKEND)).toBe(false)
  })
})
