// Prefs section "display" (layer options). The theme key is written by the
// theme picker panel from the themes layer. An unknown theme id means System.

import * as s from '../schema.js'

export const SECTION = 'display'
export const OWNER = 'options'

// UI languages. Each name is in its own language, for the Language select.
// The code is also the BCP-47 tag for Intl dates and numbers.
export const LANGUAGES = Object.freeze(['en', 'de', 'it', 'ka', 'fi', 'zh'])
export const LANGUAGE_NAMES = Object.freeze({ en: 'English', de: 'Deutsch', it: 'Italiano', ka: 'ქართული', fi: 'Suomi', zh: '简体中文' })

// A language tag or SquirrelMail locale (de-DE, it_IT, ka_GE, zh_CN.UTF-8)
// -> one of LANGUAGES, or '' when boomail does not have it. Chinese is
// Simplified only: Traditional (zh-TW, zh-HK, zh-MO, zh-Hant) is ''.
export function baseLanguage(tag) {
  const parts = String(tag || '').trim().toLowerCase().split(/[.@]/)[0].split(/[-_]/)
  const base = parts[0]
  if (base === 'zh' && parts.slice(1).some(p => ['tw', 'hk', 'mo', 'hant'].includes(p))) return ''
  return LANGUAGES.includes(base) ? base : ''
}

export const themeId = s.string({ min: 1, max: 64, pattern: /^[a-z0-9][a-z0-9-]*$/ })

export const schema = s.object({
  timezone: s.optional(s.string({ min: 1, max: 64 }), 'America/Los_Angeles'),
  language: s.optional(s.oneOf(LANGUAGES), 'en'),
  // locale: the browser's format. Others: mdy 11/15/2026, dmy 15/11/2026, ymd 2026-11-15.
  dateFormat: s.optional(s.oneOf(['locale', 'mdy', 'dmy', 'ymd']), 'locale'),
  hour24: s.optional(s.boolean(), false),
  pageSize: s.optional(s.number({ int: true, min: 10, max: 1000 }), 50),
  theme: s.optional(themeId, 'system')
})
export const defaults = () => s.check(schema, {}).value
