// Session passwords are kept in memory, encrypted with AES-256-GCM under a
// key that exists only in this process. A heap dump or a log of a session
// object does not show the password.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const KEY = randomBytes(32)

export function seal(text, key = KEY) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([c.update(String(text), 'utf8'), c.final()])
  return Object.freeze({ iv, tag: c.getAuthTag(), data })
}

export function open(box, key = KEY) {
  const d = createDecipheriv('aes-256-gcm', key, box.iv)
  d.setAuthTag(box.tag)
  return Buffer.concat([d.update(box.data), d.final()]).toString('utf8')
}

// 256-bit random id, base64url (43 characters).
export const randomId = (bytes = 32) => randomBytes(bytes).toString('base64url')
