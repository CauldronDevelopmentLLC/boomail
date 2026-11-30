// SquirrelMail prefs to the boomail prefs document (plan #spec-migrate).
// Every value is checked against its shared/prefs schema. A value that does
// not fit keeps the boomail default and gets a warning.

import * as s from '../../../shared/schema.js'
import { prefs as prefsSchema, VERSION } from '../../../shared/prefs/index.js'
import * as identities from '../../../shared/prefs/identities.js'
import * as display from '../../../shared/prefs/display.js'
import * as list from '../../../shared/prefs/list.js'
import * as folders from '../../../shared/prefs/folders.js'
import * as compose from '../../../shared/prefs/compose.js'
import * as signature from '../../../shared/prefs/signature.js'

// chosen_theme file name to boomail theme id. Theme ids may not hold "_"
// (shared/prefs/display.js), so Black Bean Burrito is black-bean-burrito.
export const THEME_MAP = Object.freeze({
  'boo2.php': 'boo2',
  'slashdot_theme.php': 'slashdot',
  'dompie_theme.php': 'dompie',
  'black_bean_burrito_theme.php': 'black-bean-burrito'
})

// SquirrelMail index_order column numbers (functions/mailbox_display.php).
// 1 is the checkbox, which boomail always shows.
const COLUMN_MAP = { 2: 'from', 3: 'date', 4: 'subject', 5: 'flags', 6: 'size' }

// SquirrelMail sort numbers (functions/imap_messages.php). 6 is no sort,
// which shows the newest arrival first.
const SORT_MAP = {
  0: { field: 'date', dir: 'desc' }, 1: { field: 'date', dir: 'asc' },
  2: { field: 'from', dir: 'desc' }, 3: { field: 'from', dir: 'asc' },
  4: { field: 'subject', dir: 'desc' }, 5: { field: 'subject', dir: 'asc' },
  6: { field: 'arrival', dir: 'desc' },
  8: { field: 'size', dir: 'desc' }, 9: { field: 'size', dir: 'asc' }
}

const UNSEEN_NOTIFY = { 1: 'none', 2: 'inbox', 3: 'all', 4: 'all', 5: 'all' }
const UNSEEN_TYPE = { 1: 'unseen', 2: 'both' }
const CITATION = { none: 'none', author_said: 'author_said', quote_who: 'quote_who', date_time_author: 'date_time_author' }

// Keys that are never imported. Listed by name in import.log, never by value.
const DROPPED = [
  [/^mailfetch_/, 'mail fetch (passwords are never imported)'],
  [/^security_tokens$/, 'stale data'],
  [/^my_last_|^my_page_first_shown$/, 'stale data'],
  [/^hililist$/, 'highlight rules: dropped feature'],
  [/^newmail_/, 'new mail sounds and popups: boomail has no sound'],
  [/^bayesspam_/, 'dropped feature'],
  [/^spamcop_|^spamassassin$|^filters_spam/, 'dropped feature'],
  [/^(allow_partial_encryption|auto_encrypt|auto_sign|automatic_key_lookup|encrypt_to_self|signing_key_id|trusted_key_id|use_signing_key_id|use_trusted_key_id)$/, 'gpg: dropped feature'],
  [/^date_format$/, 'folder pane clock: dropped feature'],
  [/^(show_full_date|show_html_default|attachment_common_show_images)$/, 'always on in boomail']
]

const bool = v => ['1', 'on', 'true', 'yes'].includes(String(v).trim().toLowerCase())
  ? true
  : ['0', 'off', 'false', 'no', ''].includes(String(v).trim().toLowerCase()) ? false : undefined

const isValidTimeZone = tz => {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true } catch { return false }
}

// "Name <addr>" or "addr" to addr.
const bareAddress = v => {
  const m = /<([^<>]*)>\s*$/.exec(v)
  return (m ? m[1] : v).trim()
}

// Map one user's prefs. Returns { doc, warnings, used, dropped, counts }.
//   prefs      Map from parsePrefs()
//   login      lowercase login address
//   signatures Map index -> text (0 is .sig, N is .siN)
export function mapPrefs(prefs, { login, signatures = new Map() } = {}) {
  const warnings = []
  const used = new Set()
  const get = k => { if (prefs.has(k)) used.add(k); return prefs.get(k) }
  const has = k => prefs.has(k)

  const put = (section, mod, key, value, from) => {
    if (value === undefined) return
    const r = s.check(mod.schema.shape[key], value)
    if (r.ok) section[key] = r.value
    else warnings.push(`${from}: value does not fit ${mod.SECTION}.${key}; kept the default.`)
  }

  // Identities: 0 is full_name/email_address/reply_to and the .sig file,
  // N is full_nameN/email_addressN/reply_toN and the .siN file. Each
  // identity becomes one address with its own name, signature and Reply-To.
  // prefix_sig: boomail has no "-- " option; the line goes into each
  // signature's text.
  const sigText = i => (signatures.get(i) ?? '').replace(/\s+$/, '')
  const nameOf = i => (get(`full_name${i ? i : ''}`) ?? '').trim()
  const count = Math.max(1, Number.parseInt(get('identities') ?? '1', 10) || 1)
  const prefixSig = has('prefix_sig') && bool(get('prefix_sig'))
  const ids = { addresses: [] }
  const fits = (key, v) => s.check(identities.address.shape[key], v).ok
  for (let i = 0; i < count; i++) {
    const sfx = i ? String(i) : ''
    let email = bareAddress(get(`email_address${sfx}`) ?? '')
    if (!email && i === 0) email = login
    if (!email) {
      if (nameOf(i) || sigText(i).trim()) warnings.push(`identity ${i}: no email address; skipped with its name and signature.`)
      else warnings.push(`identity ${i}: no email address; skipped.`)
      continue
    }
    let replyTo = bareAddress(get(`reply_to${sfx}`) ?? '')
    if (replyTo && !s.isEmail(replyTo)) {
      warnings.push(`identity ${i}: reply_to is not one address; dropped it.`)
      replyTo = ''
    }
    let name = nameOf(i)
    if (!fits('name', name)) {
      warnings.push(`identity ${i}: name does not fit identities.addresses[].name; not imported.`)
      name = ''
    }
    let sg = sigText(i)
    if (prefixSig && sg.trim() && !/^-- ?\r?\n/.test(sg)) {
      if (fits('signature', '-- \n' + sg)) sg = '-- \n' + sg
      else warnings.push(`identity ${i}: prefix_sig: the signature is too long to add the "-- " line; not added.`)
    }
    if (!fits('signature', sg)) {
      warnings.push(`identity ${i}: signature does not fit identities.addresses[].signature; not imported.`)
      sg = ''
    }
    const r = s.check(identities.address, { email, name, signature: sg, replyTo, default: i === 0 })
    if (!r.ok) {
      warnings.push(`identity ${i}: ${r.errors.map(e => `${e.path} ${e.message}`).join(' ')} Skipped.`)
      continue
    }
    if (ids.addresses.some(x => x.email.toLowerCase() === r.value.email.toLowerCase())) {
      warnings.push(`identity ${i}: same address as an earlier identity; skipped.`)
      continue
    }
    ids.addresses.push(r.value)
  }
  for (const k of signatures.keys()) {
    if (k >= count && signatures.get(k).trim()) warnings.push(`signature ${k}: no identity ${k}; not imported.`)
  }
  if (ids.addresses.length && !ids.addresses.some(x => x.default)) ids.addresses[0].default = true
  const signed = ids.addresses.filter(a => a.signature.trim()).length

  // Signature options.
  const sig = {}
  if (has('sig_first')) put(sig, signature, 'sigFirst', bool(get('sig_first')), 'sig_first')
  // use_signature: missing means on (user decision).
  if (has('use_signature')) {
    const on = bool(get('use_signature'))
    if (on === undefined) warnings.push('use_signature: unknown value; kept the default (on).')
    else put(sig, signature, 'enabled', on, 'use_signature')
    if (on === false && signed) {
      warnings.push('use_signature was off. Signature text kept; signatures are off.')
    }
  }

  // Display.
  const disp = {}
  if (has('timezone')) {
    const tz = get('timezone').trim()
    if (tz && tz !== 'none') {
      if (isValidTimeZone(tz)) put(disp, display, 'timezone', tz, 'timezone')
      else warnings.push('timezone: not a known time zone; kept the default.')
    }
  }
  if (has('language')) {
    const lang = get('language').trim()
    const code = squirrelLanguage(lang)
    if (code) disp.language = code
    else warnings.push(`language "${lang}": boomail has no such language; set to English.`)
  }
  if (has('hour_format')) {
    const h = get('hour_format').trim()
    if (h === '1') disp.hour24 = true
    else if (h === '2') disp.hour24 = false
    else warnings.push('hour_format: unknown value; kept the default.')
  }
  if (has('show_num')) {
    const n = Number.parseInt(get('show_num'), 10)
    if (Number.isFinite(n)) {
      const c = Math.min(500, Math.max(10, n))
      if (c !== n) warnings.push(`show_num ${n}: boomail allows 10 to 500; set to ${c}.`)
      put(disp, display, 'pageSize', c, 'show_num')
    } else warnings.push('show_num: not a number; kept the default.')
  }
  if (has('chosen_theme')) {
    const file = get('chosen_theme').trim().split('/').pop()
    if (THEME_MAP[file]) disp.theme = THEME_MAP[file]
    else if (file) {
      disp.theme = 'system'
      warnings.push(`theme "${file}" is not shipped; set to System.`)
    }
  }

  // Message list.
  const lst = {}
  const order = []
  for (let i = 1; has(`order${i}`); i++) order.push(get(`order${i}`).trim())
  if (order.length) {
    const cols = [...new Set(order.map(n => COLUMN_MAP[n]).filter(Boolean))]
    if (cols.length) put(lst, list, 'columns', cols, 'orderN')
  }
  if (has('sort')) {
    const so = SORT_MAP[get('sort').trim()]
    if (so) put(lst, list, 'sort', so, 'sort')
    else warnings.push('sort: unknown value; kept the default.')
  }
  const threadFolders = []
  const collapsed = []
  for (const [k, v] of prefs) {
    if (k.startsWith('thread_') && k.length > 7) { used.add(k); if (bool(v)) threadFolders.push(k.slice(7)) }
    if (k.startsWith('collapse_folder_') && k.length > 16) { used.add(k); if (bool(v)) collapsed.push(k.slice(16)) }
  }
  if (threadFolders.length) put(lst, list, 'threadFolders', threadFolders, 'thread_<folder>')

  // Folders.
  const fld = {}
  if (collapsed.length) put(fld, folders, 'collapsed', collapsed, 'collapse_folder_<folder>')
  if (has('unseen_notify')) {
    const v = UNSEEN_NOTIFY[get('unseen_notify').trim()]
    if (v) fld.unseenNotify = v
    else warnings.push('unseen_notify: unknown value; kept the default.')
  }
  if (has('unseen_type')) {
    const v = UNSEEN_TYPE[get('unseen_type').trim()]
    if (v) fld.unseenType = v
    else warnings.push('unseen_type: unknown value; kept the default.')
  }

  // Compose.
  const cmp = {}
  if (has('reply_citation_style')) {
    const raw = get('reply_citation_style').trim()
    const v = CITATION[raw]
    if (v) cmp.citationStyle = v
    else warnings.push(`reply_citation_style "${raw}": not supported; kept the default.`)
  }
  if (has('include_self_reply_all')) put(cmp, compose, 'includeSelfReplyAll', bool(get('include_self_reply_all')), 'include_self_reply_all')

  // Filters are converted elsewhere.
  for (const k of prefs.keys()) if (/^filter\d+$/.test(k)) used.add(k)

  const doc = { version: VERSION, identities: ids, signature: sig, display: disp, list: lst, folders: fld, compose: cmp }
  const r = s.check(prefsSchema, doc)
  if (!r.ok) throw new Error(`Prefs do not match shared/prefs: ${r.errors[0].path} ${r.errors[0].message}`)

  // Keys not used: dropped on purpose, or unknown.
  const dropped = []
  for (const k of prefs.keys()) {
    if (used.has(k)) continue
    const why = DROPPED.find(([re]) => re.test(k))
    dropped.push({ key: k, reason: why ? why[1] : 'no boomail setting' })
  }

  return { doc: r.value, warnings, dropped, counts: { addresses: ids.addresses.length, signatures: signed } }
}

// SquirrelMail language (en_US, de_DE, it_IT, ka_GE, ka, fi_FI, zh_CN, de_DE.UTF-8, ...)
// -> a boomail language, or '' when boomail does not have it. Empty is English.
export function squirrelLanguage(value) {
  if (!String(value || '').trim()) return 'en'
  return display.baseLanguage(value)
}
