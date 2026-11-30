// Phase 4. At start: read /etc/boomail/ai.json once, so a bad file shows in
// the journal right away (../lib/ai.js). At shutdown: run every
// onSessionEnd hook with reason 'restart', so a running AI turn or job
// stops before the process goes.
import { getAiSite } from '../lib/ai.js'
import { endAllSessionHooks } from '../lib/core.js'

export default defineNitroPlugin(nitroApp => {
  try {
    if (getAiSite().enabled) console.log('boomail: AI assistant is on for this site')
  } catch (err) {
    console.error(`boomail: reading the AI site file failed: ${err.message}`)
  }
  nitroApp.hooks.hook('close', () => {
    endAllSessionHooks('restart')
  })
})
