import { describe, it, expect } from 'vitest'
import { passwordProblem, PASSWORD_MIN } from '../lib/policy.js'

describe('password policy', () => {
  const user = 'joe@example.com'
  it('accepts a good password', () => {
    expect(passwordProblem({ user, current: 'old-secret', next: 'new-secret-1' })).toBe(null)
  })
  it('needs the minimum length', () => {
    expect(PASSWORD_MIN).toBe(8)
    expect(passwordProblem({ user, next: '1234567' })).toBe('short')
    expect(passwordProblem({ user, next: '12345678' })).toBe(null)
  })
  it('refuses control characters', () => {
    expect(passwordProblem({ user, next: 'abcd\nefgh' })).toBe('control')
    expect(passwordProblem({ user, next: 'abcd\tefgh' })).toBe('control')
    expect(passwordProblem({ user, next: 'abcd\u0000efgh' })).toBe('control')
  })
  it('refuses the current password and the address', () => {
    expect(passwordProblem({ user, current: 'same-secret', next: 'same-secret' })).toBe('same')
    expect(passwordProblem({ user, next: 'JOE@example.com' })).toBe('address')
    expect(passwordProblem({ user: 'josephine@example.com', next: 'JOSEPHINE' })).toBe('address')
  })
  it('refuses a password of only spaces', () => {
    expect(passwordProblem({ user, next: '         ' })).toBe('blank')
  })
  it('allows spaces and unicode', () => {
    expect(passwordProblem({ user, next: 'correct horse ü/&' })).toBe(null)
  })
})
