// The per-user recipient limit: 200 per sliding hour.

import { describe, it, expect } from 'vitest'
import { createSendLimiter, SEND_LIMIT, WINDOW_MS } from '../../server/lib/send-limit.js'

const MIN = 60 * 1000

function setup() {
  const clock = { t: Date.parse('2026-11-16T10:00:00Z') }
  const limiter = createSendLimiter({ now: () => clock.t })
  return { clock, limiter }
}

describe('createSendLimiter', () => {
  it('defaults to 200 recipients per 60 minutes', () => {
    expect(SEND_LIMIT).toBe(200)
    expect(WINDOW_MS).toBe(60 * MIN)
  })

  it('allows exactly the limit', () => {
    const { limiter } = setup()
    limiter.reserve('ann@example.com', 150)
    expect(() => limiter.reserve('ann@example.com', 50)).not.toThrow()
    expect(limiter.used('ann@example.com')).toBe(200)
  })

  it('refuses one over, says how many are left and when to try again', () => {
    const { limiter, clock } = setup()
    limiter.reserve('ann@example.com', 120)
    clock.t += 20 * MIN
    limiter.reserve('ann@example.com', 80)
    let err
    try { limiter.reserve('ann@example.com', 1) } catch (e) { err = e }
    expect(err).toMatchObject({ code: 'RATE_LIMITED', status: 429, field: 'to' })
    expect(err.message).toBe('You can send to at most 200 recipients per hour. You have 0 left, and this message has 1. You can send it in 40 minutes.')
    expect(limiter.used('ann@example.com')).toBe(200)
  })

  it('slides the window: old sends stop counting after 60 minutes', () => {
    const { limiter, clock } = setup()
    limiter.reserve('ann@example.com', 120)
    clock.t += 20 * MIN
    limiter.reserve('ann@example.com', 80)
    clock.t += 40 * MIN - 1
    expect(() => limiter.reserve('ann@example.com', 1)).toThrow(/in 1 minute\./)
    clock.t += 1
    expect(limiter.used('ann@example.com')).toBe(80)
    expect(() => limiter.reserve('ann@example.com', 120)).not.toThrow()
    expect(() => limiter.reserve('ann@example.com', 1)).toThrow(/You have 0 left/)
  })

  it('waits only as long as needed for the message to fit', () => {
    const { limiter, clock } = setup()
    limiter.reserve('ann@example.com', 10) // leaves at 11:00
    clock.t += 10 * MIN
    limiter.reserve('ann@example.com', 190) // leaves at 11:10
    clock.t += 5 * MIN
    expect(() => limiter.reserve('ann@example.com', 10)).toThrow(/in 45 minutes/)
    expect(() => limiter.reserve('ann@example.com', 11)).toThrow(/in 55 minutes/)
  })

  it('counts per user, any case', () => {
    const { limiter } = setup()
    limiter.reserve('Ann@Example.com', 200)
    expect(() => limiter.reserve('bo@example.com', 200)).not.toThrow()
    expect(() => limiter.reserve('ann@example.com', 1)).toThrow()
  })

  it('refuses a message with more than 200 recipients outright', () => {
    const { limiter } = setup()
    expect(() => limiter.reserve('ann@example.com', 201)).toThrow('A message can go to at most 200 recipients. This one has 201.')
    expect(limiter.used('ann@example.com')).toBe(0)
  })

  it('gives a reservation back on release', () => {
    const { limiter } = setup()
    const release = limiter.reserve('ann@example.com', 150)
    release()
    release()
    expect(limiter.used('ann@example.com')).toBe(0)
  })
})
