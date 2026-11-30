// The prefs store behind this.$prefs (contract: shared/plugins.js).
// get(section) returns the section (read it in computed; do not change it).
// set(section, value) checks the section, then saves the whole document
// with PUT /api/prefs. Saves run one at a time, so two sections saved at
// once both stick.

import { reactive } from 'vue'
import * as s from '#shared/schema.js'
import { BoomailError } from '#shared/errors.js'
import { SECTIONS, defaultPrefs } from '#shared/prefs/index.js'
import { onClear } from './reset.js'

let api = null
let queue = Promise.resolve()
const changeListeners = new Set()

export const prefs = reactive({
  loaded: false,
  doc: defaultPrefs(),

  get(section) {
    if (!Object.hasOwn(SECTIONS, section)) throw new Error(`Unknown prefs section ${section}`)
    return prefs.doc[section]
  },

  set(section, value) {
    if (!Object.hasOwn(SECTIONS, section)) return Promise.reject(new Error(`Unknown prefs section ${section}`))
    const r = s.check(SECTIONS[section].schema, value)
    if (!r.ok) {
      const first = r.errors[0]
      return Promise.reject(new BoomailError('BAD_REQUEST', first.message, { field: first.path || undefined }))
    }
    const job = queue.catch(() => {}).then(async () => {
      const doc = { ...JSON.parse(JSON.stringify(prefs.doc)), [section]: r.value }
      const saved = await api.prefs.put(doc)
      setDoc(saved)
      return prefs.doc[section]
    })
    queue = job
    return job
  }
})

function setDoc(doc) {
  const before = prefs.doc
  prefs.doc = doc
  prefs.loaded = true
  for (const fn of changeListeners) fn(doc, before)
}

export function configurePrefs({ api: a }) {
  api = a
}

export async function loadPrefs(options) {
  setDoc(await api.prefs.get(options))
  return prefs.doc
}

// fn(doc, before) after every load and save. Returns off().
export function onPrefsChange(fn) {
  changeListeners.add(fn)
  return () => changeListeners.delete(fn)
}

export function clearPrefs() {
  prefs.doc = defaultPrefs()
  prefs.loaded = false
}

onClear(clearPrefs)
