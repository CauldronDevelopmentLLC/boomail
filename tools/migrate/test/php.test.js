import { describe, expect, it } from 'vitest'
import { looksSerialized, toList, unserialize } from '../lib/php.js'

describe('unserialize', () => {
  it('reads scalars', () => {
    expect(unserialize('N;')).toBe(null)
    expect(unserialize('b:1;')).toBe(true)
    expect(unserialize('b:0;')).toBe(false)
    expect(unserialize('i:-42;')).toBe(-42)
    expect(unserialize('d:1.5;')).toBe(1.5)
    expect(unserialize('s:3:"a;b";')).toBe('a;b')
  })

  it('counts string length in bytes', () => {
    expect(unserialize('s:5:"héllo";'.replace('héllo', 'héll'))).toBe('héll')
    expect(unserialize(Buffer.from('s:2:"é";', 'utf8'))).toBe('é')
  })

  it('reads arrays and objects', () => {
    const v = unserialize('a:2:{i:0;a:2:{s:4:"name";s:3:"Bob";s:5:"color";s:6:"ff0000";}i:1;s:1:"x";}')
    expect(toList(v)).toEqual([{ name: 'Bob', color: 'ff0000' }, 'x'])
    expect(unserialize('O:3:"Foo":1:{s:1:"a";i:1;}')).toEqual({ __class: 'Foo', a: 1 })
  })

  it('never runs code and rejects bad input', () => {
    expect(() => unserialize('s:10:"short";')).toThrow()
    expect(() => unserialize('x:1;')).toThrow()
    expect(() => unserialize('i:1;junk')).toThrow()
    expect(() => unserialize('a:1:{i:0;')).toThrow()
  })

  it('spots serialized values', () => {
    expect(looksSerialized('a:0:{}')).toBe(true)
    expect(looksSerialized('INBOX.Lists')).toBe(false)
  })
})
