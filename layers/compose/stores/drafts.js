// Draft autosave. One saver per open compose page.
//
//   const saver = createDraftSaver({ api: this.$api, draftId, read: () => this.draft() })
//   saver.start()            check every 30 s; save when something changed
//   saver.touch()            the user changed something
//   await saver.saveNow()    the Save draft button
//   saver.stop()             on send, discard or leaving the page
//   await saver.idle()       wait for a save that is still running
//
// ready() (optional) returns false while the draft cannot be saved yet, for
// example while From has no name part. Autosave waits until it is true.
//
// The state is reactive: status ('idle' | 'saving' | 'saved' | 'error'),
// dirty, savedAt (ISO text or null), folder and uid of the saved copy, error.

import { reactive } from 'vue'

export const AUTOSAVE_MS = 30000

export function createDraftSaver({ api, draftId, read, ready = () => true, interval = AUTOSAVE_MS, timers = globalThis }) {
  let timer = null
  let queue = Promise.resolve()
  let pending = 0
  let version = 0
  let savedVersion = 0

  const state = reactive({
    draftId,
    status: 'idle',
    dirty: false,
    savedAt: null,
    folder: null,
    uid: null,
    error: ''
  })

  function touch() {
    version++
    state.dirty = true
  }

  async function save() {
    const v = version
    state.status = 'saving'
    state.error = ''
    try {
      const r = await api.compose.saveDraft({ id: draftId }, read())
      savedVersion = Math.max(savedVersion, v)
      state.dirty = version !== savedVersion
      Object.assign(state, { status: 'saved', savedAt: r.savedAt, folder: r.folder, uid: r.uid })
      return r
    } catch (err) {
      state.status = 'error'
      state.error = err?.message || 'The draft was not saved.'
      throw err
    }
  }

  // One save at a time. A save asked for during a save runs after it.
  function saveNow() {
    pending++
    const run = queue.then(save)
    // The queue never rejects: the caller of saveNow gets the error.
    queue = run.finally(() => { pending-- }).catch(() => {})
    return run
  }

  async function tick() {
    if (version !== savedVersion && pending === 0 && ready()) await saveNow().catch(() => {})
  }

  function start() {
    if (timer === null) timer = timers.setInterval(tick, interval)
  }

  function stop() {
    if (timer !== null) timers.clearInterval(timer)
    timer = null
  }

  const idle = () => queue.catch(() => {})

  return { state, touch, saveNow, tick, start, stop, idle }
}
