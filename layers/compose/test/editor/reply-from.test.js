import { describe, it, expect } from 'vitest'
import {
  matchReplyFrom, replyCandidates, defaultIdentityIndex, findIdentity, identityMatches, isOwnAddress,
  identityAddress, wildcardNamePart, fallbackIdentities
} from '../../utils/reply-from.js'

const ids = [
  { name: 'Jo Example', email: 'jo@labs.example', signature: 'Jo\nExample', default: true },
  { name: 'Jo Example', email: 'joe@example.com', signature: 'Joe' },
  { name: 'Jo Example', email: '*@jo.example.com', signature: 'JC wildcard' },
  { name: 'Hackers', email: '*@club.example', signature: '' }
]

describe('identity matching', () => {
  it('matches fixed entries without case', () => {
    expect(identityMatches(ids[1], 'Joe@example.com')).toBe(true)
    expect(identityMatches(ids[1], 'joe@example.org')).toBe(false)
  })

  it('matches a wildcard in its exact domain only', () => {
    expect(identityMatches(ids[2], 'quotes@jo.example.com')).toBe(true)
    expect(identityMatches(ids[2], 'quotes@JO.example.com')).toBe(true)
    expect(identityMatches(ids[2], 'quotes@x.jo.example.com')).toBe(false)
    expect(identityMatches(ids[2], '@jo.example.com')).toBe(false)
    expect(identityMatches(ids[2], 'jo.example.com')).toBe(false)
  })

  it('prefers a fixed entry over a wildcard', () => {
    const list = [{ name: '', email: '*@a.com' }, { name: '', email: 'me@a.com' }]
    expect(findIdentity(list, 'me@a.com')).toBe(1)
    expect(findIdentity(list, 'you@a.com')).toBe(0)
  })

  it('picks the default entry, else the first', () => {
    expect(defaultIdentityIndex(ids)).toBe(0)
    expect(defaultIdentityIndex([{ email: 'a@b.c' }, { email: 'd@e.f', default: true }])).toBe(1)
    expect(defaultIdentityIndex([{ email: 'a@b.c' }])).toBe(0)
  })
})

describe('reply From rule', () => {
  it('checks To, Cc, X-Original-To and Delivered-To in that order', () => {
    const m = {
      to: [{ name: 'Maria', address: 'maria@example.it' }],
      cc: [{ name: '', address: 'joe@example.com' }],
      xOriginalTo: [{ name: '', address: 'quotes@jo.example.com' }],
      deliveredTo: [{ name: '', address: 'jo@labs.example' }]
    }
    expect(replyCandidates(m)).toEqual(['maria@example.it', 'joe@example.com', 'quotes@jo.example.com', 'jo@labs.example'])
    expect(matchReplyFrom(ids, replyCandidates(m))).toEqual({ index: 1, address: 'joe@example.com' })
  })

  it('uses the exact address that matched a wildcard', () => {
    const m = { to: [{ name: '', address: 'quotes@jo.example.com' }], cc: [], xOriginalTo: [], deliveredTo: [] }
    expect(matchReplyFrom(ids, replyCandidates(m))).toEqual({ index: 2, address: 'quotes@jo.example.com' })
  })

  it('falls through to Delivered-To for Bcc mail', () => {
    const m = { to: [{ name: '', address: 'list@lists.example.org' }], cc: [], xOriginalTo: [], deliveredTo: [{ name: '', address: 'x@club.example' }] }
    expect(matchReplyFrom(ids, replyCandidates(m))).toEqual({ index: 3, address: 'x@club.example' })
  })

  it('returns null when nothing matches', () => {
    expect(matchReplyFrom(ids, ['a@b.c', '', null])).toBeNull()
  })
})

describe('addresses', () => {
  it('knows the user\'s own addresses', () => {
    expect(isOwnAddress(ids, 'any@jo.example.com')).toBe(true)
    expect(isOwnAddress(ids, 'login@example.com', 'login@example.com')).toBe(true)
    expect(isOwnAddress(ids, 'maria@example.it')).toBe(false)
  })

  it('fills a wildcard with the typed name part', () => {
    expect(identityAddress(ids[1])).toBe('joe@example.com')
    expect(identityAddress(ids[2], ' quotes ')).toBe('quotes@jo.example.com')
    expect(identityAddress(ids[2], '')).toBe('')
    expect(wildcardNamePart(ids[2], 'quotes@jo.example.com')).toBe('quotes')
    expect(wildcardNamePart(ids[2], 'quotes@other.com')).toBe('')
  })

  it('offers the login address when the list is empty', () => {
    expect(fallbackIdentities([], 'me@example.com')).toEqual([{ name: '', email: 'me@example.com', replyTo: '', signature: '', default: true }])
    expect(fallbackIdentities(ids, 'me@example.com')).toBe(ids)
  })
})
