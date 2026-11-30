// HTML to plain text, for HTML-only mail: compose quotes it in replies and
// the AI envelope hands it to the model (plan #ai-envelope). No packages: a
// small tokenizer and an element stack.
//
//   htmlToText(html, opts) -> 'text'
//   htmlToTextInfo(html, opts) -> { text, links, hiddenTextRemoved, truncated }
//     links              visible links (<a href>, not "#...") in the text
//     hiddenTextRemoved  true when an element hidden by inline style or the
//                        hidden attribute held text that was dropped, or
//                        text nested deeper than MAX_DEPTH (256) was dropped
//     truncated          the input was longer than MAX_INPUT (2 MB of
//                        characters) and only its start was read
// Time and memory are linear in the input: every scan of the open elements
// is bounded by MAX_DEPTH, and counters replace the rest.
//
// opts (all default true):
//   linkHosts   "text [example.com]" after a link; mailto shows the
//               address, other schemes "[tel:]". Left out when the text
//               already is the host, address or URL.
//   bullets     "- " before an item of <ul>, "1. " of <ol>, nested lists
//               indented by two spaces
//   dropHidden  drop elements hidden by display:none, visibility:hidden,
//               a zero (or 1px) font size, opacity:0, mso-hide:all,
//               color:transparent, height or max-height 0 with
//               overflow:hidden, or the hidden attribute. Stylesheet rules
//               are not seen.
//
// Like compose's first converter: script, style, head and title go; <br>
// and the end of p, div, tr, li, h1-h6 and blockquote end a line; entities
// are decoded; at most one blank line in a row; trimmed. It also starts a
// line before a block, keeps <pre> as it is, collapses other white space
// as a browser does, and puts a space between table cells.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'basefont', 'frame', 'keygen'])
// Content dropped whole (raw text, or never shown).
const DROP = new Set(['script', 'style', 'head', 'title', 'template', 'textarea', 'xmp', 'iframe', 'object', 'svg', 'math', 'noembed', 'noframes'])
const RAW = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes'])
// A newline at their end, as compose's converter did.
const LINE_END = new Set(['p', 'div', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote'])
// A line break before them.
const BLOCK = new Set([...LINE_END, 'ul', 'ol', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'pre', 'hr', 'section', 'article', 'header', 'footer', 'nav', 'aside', 'main', 'address', 'figure', 'figcaption', 'form', 'fieldset', 'center', 'details', 'summary', 'caption'])
// Opening one of these closes an open element of the group, as a browser
// does (<li>a<li>b). Any other block closes an open p.
const AUTO_CLOSE = { li: ['li'], p: ['p'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'], dt: ['dt', 'dd'], dd: ['dt', 'dd'], option: ['option'], a: ['a'], body: ['head'] }
// Elements that stop the search for an element to auto-close.
const SCOPE = new Set(['ul', 'ol', 'dl', 'table', 'td', 'th', 'select', 'html'])
// What may stand in <head>; anything else ends a head left open.
const HEAD_OK = new Set(['head', 'meta', 'link', 'title', 'style', 'script', 'base', 'noscript', 'template'])
// Foreign elements where <x/> really closes.
const FOREIGN = new Set(['svg', 'math'])
const P_GROUP = ['p']
// Limits against hostile HTML: open elements kept (deeper ones and their
// text are dropped), and characters read (the rest is cut, truncated: true).
const MAX_DEPTH = 256
const MAX_INPUT = 2 * 1024 * 1024

const ENTITIES = {
  nbsp: '\u00a0', lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", copy: '©', reg: '®', trade: '™',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  bull: '•', middot: '·', euro: '€', pound: '£', yen: '¥', cent: '¢', sect: '§', para: '¶', deg: '°',
  plusmn: '±', times: '×', divide: '÷', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›', iexcl: '¡', iquest: '¿',
  shy: '', zwnj: '\u200c', zwj: '\u200d', ensp: ' ', emsp: ' ', thinsp: ' ', frac12: '½', frac14: '¼', frac34: '¾',
  auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', egrave: 'è',
  ecirc: 'ê', aacute: 'á', agrave: 'à', acirc: 'â', iacute: 'í', oacute: 'ó', ograve: 'ò', uacute: 'ú',
  ugrave: 'ù', ccedil: 'ç', ntilde: 'ñ', Eacute: 'É', aring: 'å', Aring: 'Å', oslash: 'ø', aelig: 'æ', larr: '←',
  rarr: '→', uarr: '↑', darr: '↓', check: '✓', hearts: '♥', star: '☆'
}

function decodeEntities(s) {
  return String(s).replace(/&(#\d{1,8}|#x[0-9a-f]{1,8}|[a-z][a-z0-9]{1,31});/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
      if (!n || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '\ufffd'
      return String.fromCodePoint(n)
    }
    if (Object.hasOwn(ENTITIES, e)) return ENTITIES[e]
    const l = e.toLowerCase()
    return /^(nbsp|lt|gt|amp|quot)$/.test(l) ? ENTITIES[l] : m
  })
}

// Attributes of a start tag's inside (after the name): { name: value }.
function parseAttrs(src) {
  const out = {}
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let m
  while ((m = re.exec(src))) {
    const k = m[1].toLowerCase()
    if (!Object.hasOwn(out, k)) out[k] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
  }
  return out
}

// "a: b; c: d" -> Map(a -> b), lowercase, without !important.
function parseStyle(style) {
  const out = new Map()
  for (const part of String(style || '').replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const i = part.indexOf(':')
    if (i < 0) continue
    const k = part.slice(0, i).trim().toLowerCase()
    const v = part.slice(i + 1).replace(/!\s*important/i, '').trim().toLowerCase()
    if (k) out.set(k, v)
  }
  return out
}

const ZERO = /^[+-]?0*\.?0+([a-z%]+)?$/
// A font size too small to read: 0 in any unit, or at most 1px or 1pt.
function tinySize(v) {
  if (ZERO.test(v)) return true
  const m = /^([0-9]*\.?[0-9]+)(px|pt)$/.exec(v)
  return !!m && Number(m[1]) <= 1
}

function isHidden(attrs) {
  if (Object.hasOwn(attrs, 'hidden')) return true
  if (attrs.type && String(attrs.type).toLowerCase() === 'hidden') return true
  if (!attrs.style) return false
  const st = parseStyle(attrs.style)
  const get = k => st.get(k) ?? ''
  if (get('display') === 'none') return true
  if (/^(hidden|collapse)$/.test(get('visibility'))) return true
  if (get('mso-hide') === 'all') return true
  if (st.has('font-size') && tinySize(get('font-size'))) return true
  if (st.has('font') && get('font').split(/\s+/).some(t => tinySize(t.split('/')[0]) && /^[+-]?[0-9.]/.test(t))) return true
  if (st.has('opacity') && /^0*\.?0+%?$/.test(get('opacity'))) return true
  if (get('color') === 'transparent') return true
  const clipped = /^(hidden|clip)$/.test(get('overflow')) || /^(hidden|clip)$/.test(get('overflow-y'))
  if (clipped && ['height', 'max-height', 'width', 'max-width'].some(k => st.has(k) && ZERO.test(get(k)))) return true
  return false
}

// "[example.com]" for a link, or '' when it would say nothing new.
function linkNote(href, text) {
  const h = String(href || '').trim()
  let note
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(h)?.[1]?.toLowerCase()
  if (!scheme) return ''
  if (scheme === 'mailto') {
    note = decodeURIComponentSafe(h.slice(7).split('?')[0]).trim().toLowerCase()
  } else if (scheme === 'http' || scheme === 'https' || scheme === 'ftp') {
    try { note = new URL(h).hostname.toLowerCase() } catch { note = '' }
  } else {
    note = `${scheme}:`
  }
  if (!note) return ''
  const t = text.trim().toLowerCase().replace(/\/+$/, '')
  const same = [note, h.toLowerCase().replace(/\/+$/, ''), `mailto:${note}`]
  return same.includes(t) ? '' : `[${note}]`
}

function decodeURIComponentSafe(s) {
  try { return decodeURIComponent(s) } catch { return s }
}

export function htmlToTextInfo(html, { linkHosts = true, bullets = true, dropHidden = true } = {}) {
  let src = String(html ?? '')
  const truncated = src.length > MAX_INPUT
  if (truncated) src = src.slice(0, MAX_INPUT)
  const lines = []
  // The current line as parts, with its length and last character, so a
  // very long line never has to be copied (V8 flattens a string on slice).
  let parts = []
  let lineLen = 0
  let last = ''
  let indentLen = 0 // the list prefix of the current line ("  - "), not content
  let hiddenTextRemoved = false
  let links = 0
  // Open elements: { name, hidden, drop, list?: { ordered, n }, link?: { href, line, start, part } }.
  // At most MAX_DEPTH, so every scan of it is bounded.
  const stack = []
  const lists = [] // the open ul and ol entries of stack, innermost last
  const counts = new Map() // name -> how many are open
  let hidden = 0 // hidden or dropped elements open
  let dropOpen = 0 // dropped elements open (script, style, head, ...)
  let pre = 0
  // Start tags past MAX_DEPTH: nothing is pushed and their text is dropped
  // (reported as hidden), so content nested deeper than the cap cannot
  // leak out of a hidden element. Each end tag takes one off first.
  let overflow = 0

  const isOpen = name => (counts.get(name) || 0) > 0
  const append = s => {
    if (!s) return
    parts.push(s)
    lineLen += s.length
    last = s[s.length - 1]
  }
  const hasContent = () => lineLen > indentLen
  const newline = () => { lines.push(parts.join('')); parts = []; lineLen = 0; last = ''; indentLen = 0 }
  const ensureLine = () => { if (hasContent()) newline() }
  // The current line from part index i on.
  const lineFrom = i => parts.slice(i).join('')

  function text(s) {
    if (!s) return
    if (hidden || overflow) {
      // Text in script, style or head is not shown in any client; text in
      // an element hidden by style or attribute (or past the depth cap) is
      // what we report.
      if ((overflow || !dropOpen) && /\S/.test(s)) hiddenTextRemoved = true
      return
    }
    if (pre) {
      s.replace(/\r\n?/g, '\n').split('\n').forEach((p, i) => { if (i) newline(); append(p) })
      return
    }
    let t = s.replace(/[ \t\n\r\f]+/g, ' ')
    if (!hasContent() || last === ' ') t = t.replace(/^ /, '')
    append(t)
  }

  function openLi() {
    ensureLine()
    if (!bullets) return
    const list = lists[lists.length - 1]
    const mark = list?.list.ordered ? `${list.list.n++}. ` : '- '
    const indent = '  '.repeat(Math.max(0, lists.length - 1)) + mark
    append(indent)
    indentLen = indent.length
  }

  function push(e) {
    stack.push(e)
    counts.set(e.name, (counts.get(e.name) || 0) + 1)
    if (e.list) lists.push(e)
    if (e.drop) dropOpen++
    if (e.hidden || e.drop) hidden++
    if (e.name === 'pre') pre++
  }

  function pop() {
    const e = stack.pop()
    counts.set(e.name, counts.get(e.name) - 1)
    if (e.list) lists.pop()
    if (e.drop) dropOpen--
    if (e.hidden || e.drop) hidden--
    if (e.name === 'pre') pre--
    return e
  }

  // The effects of the end of element e, once it is off the stack.
  function ended(e) {
    if (hidden || e.hidden || e.drop) return
    if (e.link && linkHosts) {
      const sameLine = e.link.line === lines.length
      const len = sameLine ? lineLen - e.link.start : lineLen - indentLen
      // Text longer than any URL cannot equal the note; skip building it.
      const linkText = len > 4096 ? '' : sameLine ? lineFrom(e.link.part) : lineFrom(0).slice(indentLen)
      const note = linkNote(e.link.href, linkText)
      if (note) append((hasContent() && last !== ' ' ? ' ' : '') + note)
    }
    // A list item ends its line once, so nested lists leave no blank lines.
    if (LINE_END.has(e.name) && e.name !== 'li') newline()
    else if (BLOCK.has(e.name)) ensureLine()
  }

  // Closes the element at stack index i and everything inside it.
  function closeAt(i) {
    if (i < 0) return
    while (stack.length > i) ended(pop())
  }

  // Closes the innermost open name (a scan of at most MAX_DEPTH, and none
  // when it is not open).
  function close(name) {
    if (!isOpen(name)) return
    let i = stack.length - 1
    while (i >= 0 && stack[i].name !== name) i--
    closeAt(i)
  }

  function autoClose(name) {
    if (isOpen('head') && !HEAD_OK.has(name)) close('head')
    const group = AUTO_CLOSE[name] || (BLOCK.has(name) ? P_GROUP : null)
    if (!group || !group.some(isOpen)) return
    let found = -1
    for (let i = stack.length - 1; i >= 0; i--) {
      if (group.includes(stack[i].name)) found = i
      else if (SCOPE.has(stack[i].name)) break
    }
    closeAt(found)
  }

  function open(name, attrs, selfClosing) {
    const isVoid = VOID.has(name) || (selfClosing && FOREIGN.has(name))
    if (overflow) {
      if (!isVoid) overflow++
      return
    }
    autoClose(name)
    const e = { name, hidden: false, drop: DROP.has(name) }
    if (dropHidden && !e.drop && isHidden(attrs)) e.hidden = true
    if (!isVoid && stack.length >= MAX_DEPTH) {
      overflow = 1
      return
    }
    if (!hidden && !e.drop && !e.hidden) {
      if (name === 'br') return newline()
      if (name === 'li') openLi()
      else if (BLOCK.has(name)) ensureLine()
      if ((name === 'td' || name === 'th') && hasContent() && last !== ' ') append(' ')
      if (name === 'ol' || name === 'ul') {
        const start = Number.parseInt(attrs.start, 10)
        e.list = { ordered: name === 'ol', n: name === 'ol' && Number.isFinite(start) ? start : 1 }
      }
      const href = String(attrs.href ?? '').trim()
      if (name === 'a' && href && !href.startsWith('#')) {
        links++
        e.link = { href, line: lines.length, start: lineLen, part: parts.length }
      }
    }
    // In HTML, <div/> opens a div; only void and foreign elements close at once.
    if (!isVoid) push(e)
  }

  function endTag(name) {
    if (overflow) {
      overflow--
      return
    }
    // </br> is a <br> in every browser.
    if (name === 'br') { if (!hidden) newline() } else close(name)
  }

  let i = 0
  const n = src.length
  const textUntil = end => {
    const s = src.slice(i, end)
    // Text in a head left open ends the head, as in a browser.
    if (!overflow && stack[stack.length - 1]?.name === 'head' && /\S/.test(s)) close('head')
    text(decodeEntities(s))
  }
  while (i < n) {
    const lt = src.indexOf('<', i)
    if (lt < 0) { textUntil(n); break }
    if (lt > i) textUntil(lt)
    i = lt
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4)
      i = end < 0 ? n : end + 3
      continue
    }
    if (src[i + 1] === '!' || src[i + 1] === '?') {
      const end = src.indexOf('>', i)
      i = end < 0 ? n : end + 1
      continue
    }
    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(src.slice(i, i + 80))
    if (!m) { text('<'); i++; continue }
    // The end of the tag, past quoted attribute values.
    let j = i + m[0].length
    let q = null
    for (; j < n; j++) {
      const c = src[j]
      if (q) { if (c === q) q = null } else if (c === '"' || c === "'") q = c
      else if (c === '>') break
    }
    const inside = src.slice(i + m[0].length, j)
    i = Math.min(n, j + 1)
    const name = m[2].toLowerCase()
    if (m[1]) {
      endTag(name)
      continue
    }
    open(name, parseAttrs(inside), /\/\s*$/.test(inside))
    if (RAW.has(name)) {
      // Raw text up to its end tag is never shown (or past the cap, dropped).
      const re = new RegExp(`</${name}\\s*>`, 'ig')
      re.lastIndex = i
      const end = re.exec(src)
      i = end ? end.index + end[0].length : n
      endTag(name)
    }
  }
  while (stack.length) ended(pop())
  if (lineLen) lines.push(parts.join(''))

  const out = lines
    .map(l => l.replace(/\u00a0/g, ' ').replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { text: out, links, hiddenTextRemoved, truncated }
}

export function htmlToText(html, opts) {
  return htmlToTextInfo(html, opts).text
}

