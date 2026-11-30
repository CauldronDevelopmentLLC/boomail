// Vitest setup. Nitro auto-imports h3 and every layer's server/utils into
// server routes. Tests run without Nitro, so this file does the same on
// globalThis. Until core provides a helper, the stub from
// shared/server-helpers.js stands in. A test can swap the stubs with
// setServerStubs() from #test/contract.js.

import * as h3 from 'h3'
import { createServerStubs, HELPERS } from '../shared/server-helpers.js'
import { installCp1252 } from '../layers/core/server/lib/cp1252.js'

// Node 20 decodes windows-1252 as plain latin1. Core's server plugin fixes
// TextDecoder in the app; tests get the same fix here.
installCp1252()

for (const [k, v] of Object.entries(h3)) {
  if (typeof v === 'function' && !(k in globalThis)) globalThis[k] = v
}

export const h3io = {
  getQuery: h3.getQuery,
  readBody: h3.readBody,
  getRouterParams: h3.getRouterParams,
  getHeader: h3.getHeader,
  setResponseStatus: h3.setResponseStatus,
  setResponseHeaders: h3.setResponseHeaders
}


globalThis.useRuntimeConfig ??= () => ({ backend: 'fake', public: {} })

// Each layer's server/utils, as Nitro would auto-import them. A file that
// cannot load yet (for example while another track is still writing a file
// it imports) is skipped with a warning, so it cannot break other layers'
// tests. Core's real server helpers (HELPERS) are NOT put on globalThis:
// tests always get the stubs, and setServerStubs() replaces them. Core's own
// tests import its real helpers directly.
const utils = import.meta.glob('../layers/*/server/utils/**/*.js')
for (const [path, load] of Object.entries(utils)) {
  let mod
  try { mod = await load() } catch (e) {
    console.warn(`test/setup.js: skipped ${path}: ${e.message.split('\n')[0]}`)
    continue
  }
  for (const [k, v] of Object.entries(mod)) if (k !== 'default' && !HELPERS.includes(k)) globalThis[k] = v
}

const stubs = createServerStubs({ io: h3io })
for (const k of HELPERS) globalThis[k] = stubs[k]

