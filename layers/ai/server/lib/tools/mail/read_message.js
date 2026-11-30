// read_message: one message as an envelope. The body (quotes and signature
// cut unless quoted) comes whole up to maxChars; a longer one in parts from
// offset (body.nextOffset of the previous part).

import { TEXT_MAX_CHARS } from '#shared/ai-tools.js'
import { buildEnvelope } from '../../envelope/envelope.js'
import { fetchByRef, mineOf } from './helpers.js'

export default {
  name: 'read_message',
  async run(ctx, args) {
    const { folder, fetched } = await fetchByRef(ctx.mailStore, args.ref)
    return buildEnvelope({
      folder,
      fetched,
      offset: args.offset ?? 0,
      maxChars: args.maxChars ?? TEXT_MAX_CHARS,
      quoted: !!args.quoted,
      authservId: ctx.site?.authservId || '',
      mine: mineOf(ctx)
    })
  }
}
