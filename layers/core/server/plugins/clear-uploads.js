// Sessions do not survive a restart, so uploads left in uploadDir belong to
// no one. Remove them at start. See ../lib/uploads.js.
import { clearUploadRoot } from '../lib/uploads.js'
import { getConfig } from '../lib/config.js'

export default defineNitroPlugin(() => {
  try {
    const n = clearUploadRoot(getConfig().uploadDir)
    if (n) console.log(`boomail: removed ${n} old upload folder(s)`)
  } catch (err) {
    console.error(`boomail: not clearing uploads: ${err.message}`)
  }
})
