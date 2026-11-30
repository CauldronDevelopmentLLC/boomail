import { describe, it, expect, beforeEach } from 'vitest'
import { testMessage } from '#shared/adapters.js'
import { createFakeWorld, createSubmitter, createMailStore } from '../index.js'

let world, joe
beforeEach(async () => {
  world = createFakeWorld()
  joe = await createSubmitter({ user: 'jo@example.com', password: 'boo', config: { world } })
})

const send = (from, to, sub = joe) => sub.send({ from, to, raw: testMessage({ from, to: to.join(', '), subject: 'Hi there' }) })

describe('fake Submitter', () => {
  it('needs the right password', async () => {
    await expect(createSubmitter({ user: 'jo@example.com', password: 'x', config: { world } })).rejects.toMatchObject({ code: 'AUTH_FAILED' })
  })

  it('accepts owned and wildcard addresses in any case', async () => {
    for (const from of ['jo@example.com', 'Joe@example.com', 'quotes@jo.example.com', 'anything@JO.example.com']) {
      const r = await send(from, ['someone@example.net'])
      expect(r.accepted).toEqual(['someone@example.net'])
      expect(r.response).toMatch(/^250 /)
    }
    expect(world.outbox).toHaveLength(4)
    expect(world.outbox[2]).toMatchObject({ user: 'jo@example.com', from: 'quotes@jo.example.com', to: ['someone@example.net'] })
  })

  it('refuses addresses the login does not own', async () => {
    for (const from of ['ann@example.com', 'x@sub.jo.example.com', 'jo.example.com', '']) {
      const e = await send(from, ['someone@example.net']).catch(x => x)
      expect(e.code).toBe('SENDER_REFUSED')
      expect(e.detail.reply).toMatch(/^553 5\.7\.1 /)
    }
    expect(world.outbox).toHaveLength(0)
  })

  it('names a refused recipient and sends nothing', async () => {
    const e = await send('joe@example.com', ['ok@example.net', 'bad@refused.example']).catch(x => x)
    expect(e).toMatchObject({ code: 'RECIPIENT_REFUSED', detail: { address: 'bad@refused.example' } })
    await expect(send('joe@example.com', ['not an address'])).rejects.toMatchObject({ code: 'RECIPIENT_REFUSED' })
    await expect(send('joe@example.com', [])).rejects.toMatchObject({ code: 'RECIPIENT_REFUSED' })
    expect(world.outbox).toHaveLength(0)
  })

  it('refuses a message over the size limit', async () => {
    const small = createFakeWorld({ config: { ...world.config, maxMessageSize: 50 } })
    const sub = await createSubmitter({ user: 'jo@example.com', password: 'boo', config: { world: small } })
    await expect(send('joe@example.com', ['a@example.net'], sub)).rejects.toMatchObject({ code: 'TOO_LARGE' })
  })

  it('delivers to fake users, once each, and fires new mail', async () => {
    const ann = await createMailStore({ user: 'ann@example.com', password: 'ann', config: { world } })
    const before = (await ann.status('INBOX')).total
    const events = []
    const w = await ann.watch('INBOX', e => events.push(e))
    await send('joe@example.com', ['ann@example.com', 'ann.other@example.com', 'jo@example.com'])
    expect((await ann.status('INBOX')).total).toBe(before + 1)
    await new Promise(r => setTimeout(r, 10))
    expect(events).toEqual([{ type: 'new', folder: 'INBOX', uids: [expect.any(Number)] }])
    const store = await createMailStore({ user: 'jo@example.com', password: 'boo', config: { world } })
    expect((await store.status('INBOX')).total).toBe(21)
    await w.stop()
  })

  it('fails after close', async () => {
    await joe.close()
    await expect(send('joe@example.com', ['a@example.net'])).rejects.toMatchObject({ code: 'MAIL_SERVER' })
  })
})
