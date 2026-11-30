// this.$t(key, params?) -> text. key is "<layer>.<name>". {name} in the
// text is replaced from params. Lookup: the current language, then English,
// then the key itself.
// Each layer adds its messages with $t.add(layer, messages, lang), from its
// messages files, for example layers/core/messages/en.js and de.js. lang
// defaults to 'en'.
//   $t.locale             the current language: en, de, it or ka (reactive)
//   $t.locale = 'de'      switches every $t call at once (unknown -> en)
//   $t.tag                the BCP-47 tag for Intl, same as the code
//   $t.languages          the codes, $t.names their own-language names
//   $t.error(err)         text for an API error (core.error.<code>, else err.message)
// Plain modules (date formatting) read the language with currentTag().

import { reactive } from 'vue'
import { LANGUAGES, LANGUAGE_NAMES, baseLanguage } from '#shared/prefs/display.js'

export { LANGUAGES, LANGUAGE_NAMES }

// The language of the running app. The core i18n plugin's $t uses it.
export const localeState = reactive({ locale: 'en' })

export const normalizeLanguage = lang => (LANGUAGES.includes(lang) ? lang : 'en')

// The BCP-47 tag of the current UI language, for Intl. Reactive in computed.
export const currentTag = () => localeState.locale

export function fill(text, params) {
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (params && k in params ? String(params[k]) : m))
}

// state: a reactive { locale }; the plugin passes localeState, tests a new one.
export function createT(initial = {}, { state = reactive({ locale: 'en' }) } = {}) {
  const dicts = Object.fromEntries(LANGUAGES.map(l => [l, {}]))
  Object.assign(dicts.en, initial)
  const t = (key, params = {}) => {
    const lang = state.locale
    const text = (lang !== 'en' ? dicts[lang]?.[key] : undefined) ?? dicts.en[key] ?? key
    return fill(text, params)
  }
  t.add = (layer, messages, lang = 'en') => {
    if (!LANGUAGES.includes(lang)) return
    // An empty translation falls back to English.
    for (const [k, v] of Object.entries(messages || {})) if (v !== '' && v != null) dicts[lang][`${layer}.${k}`] = String(v)
  }
  t.has = key => Object.hasOwn(dicts.en, key)
  // Text for an API error: core.error.<code> when core has one, else the
  // server's message. Server messages are English; prefer this to err.message.
  t.error = (err, params) => {
    const key = err?.code ? `core.error.${err.code}` : ''
    if (key && t.has(key)) return t(key, params)
    return err?.message || String(err ?? '')
  }
  t.setLocale = lang => (state.locale = normalizeLanguage(lang))
  Object.defineProperties(t, {
    locale: { get: () => state.locale, set: lang => { t.setLocale(lang) }, enumerable: true },
    tag: { get: () => state.locale, enumerable: true },
    languages: { value: LANGUAGES, enumerable: true },
    names: { value: LANGUAGE_NAMES, enumerable: true }
  })
  return t
}

// Before login: the language last used in this browser, else the first of
// navigator.languages we have, else English.
const STORE_KEY = 'boomail.language'

export function rememberLanguage(lang, storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORE_KEY, normalizeLanguage(lang))
  } catch {
    // Private window or blocked storage: the login page falls back.
  }
}

export function guessLanguage({ storage = globalThis.localStorage, nav = globalThis.navigator } = {}) {
  try {
    const saved = storage?.getItem(STORE_KEY)
    if (LANGUAGES.includes(saved)) return saved
  } catch {
    // Fall through.
  }
  const list = Array.isArray(nav?.languages) && nav.languages.length ? nav.languages : [nav?.language]
  for (const l of list) {
    const base = baseLanguage(l)
    if (base) return base
  }
  return 'en'
}

// Sets <html lang>.
export function applyLanguage(lang, doc = globalThis.document) {
  doc?.documentElement?.setAttribute('lang', normalizeLanguage(lang))
}
