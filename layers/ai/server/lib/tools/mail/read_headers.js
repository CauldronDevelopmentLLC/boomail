// read_headers: the header digest, or every raw header with all: true.

import { fitRows } from '#shared/ai-tools.js'
import { headerDigest, allRawHeaders } from '../../envelope/headers.js'
import { refOrThrow, goneError } from './helpers.js'

export default {
  name: 'read_headers',
  async run(ctx, args) {
    const r = refOrThrow(args.ref)
    let got
    try {
      got = await ctx.mailStore.fetchHeaders(r.folder, [r.uid])
    } catch (e) {
      if (e?.code === 'NOT_FOUND') throw goneError(args.ref)
      throw e
    }
    const h = got.headers.find(x => x.uid === r.uid)
    if (!h || got.uidValidity !== r.uidValidity) throw goneError(args.ref)
    const result = {
      ref: args.ref,
      untrusted: true,
      digest: headerDigest(h.raw, { authservId: ctx.site?.authservId || '' }),
      truncated: false
    }
    if (!args.all) return result
    const all = allRawHeaders(h.raw)
    result.headers = all.headers
    result.truncated = all.truncated
    return fitRows(result, 'headers')
  }
}
