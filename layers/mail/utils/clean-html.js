// boomail's HTML cleaner (plan #spec-deps "HTML cleaner", #spec-read).
//
// cleanHtml(html, options) parses the message HTML with the browser's
// DOMParser (inert: no scripts run, nothing loads) and keeps only the tags,
// attributes and CSS properties on the allowlists below. It:
//   - drops scripts, meta refresh, base, link, forms and form controls,
//     frames, objects, embeds, SVG and MathML
//   - drops remote CSS (@import, <link>) and url() values it cannot vet
//   - rewrites cid: images to part URLs (options.cid)
//   - hides remote images until "Show images" (options.showImages)
//   - makes links open in a new tab with rel="noopener noreferrer"
// It returns a whole document for <iframe sandbox srcdoc>, with a CSP meta
// tag: default-src 'none'; img-src data: <origin>; style-src 'unsafe-inline'.
// After "Show images", img-src also allows https:.
//
// The reader puts the result in an iframe whose sandbox never has
// allow-scripts (test/reader/sandbox.test.js fails if it ever does).

export const READER_SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox'

const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'acronym', 'address', 'article', 'aside', 'b', 'bdi', 'bdo', 'big', 'blockquote', 'br', 'caption',
  'center', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption',
  'figure', 'font', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'ins', 'kbd', 'li',
  'main', 'mark', 'nav', 'ol', 'p', 'pre', 'q', 's', 'samp', 'section', 'small', 'span', 'strike', 'strong', 'sub',
  'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'tt', 'u', 'ul', 'var', 'wbr'
])

// Removed with everything inside them.
const DROP_TAGS = new Set([
  'script', 'noscript', 'template', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'param',
  'meta', 'link', 'base', 'basefont', 'title', 'head', 'input', 'button', 'select', 'option', 'optgroup',
  'textarea', 'datalist', 'output', 'keygen', 'progress', 'meter', 'canvas', 'audio', 'video', 'source',
  'track', 'picture', 'portal', 'dialog', 'svg', 'math', 'xml', 'slot', 'style'
])

const GLOBAL_ATTRS = new Set(['align', 'valign', 'dir', 'lang', 'title', 'style', 'class', 'width', 'height', 'bgcolor', 'color'])

const TAG_ATTRS = {
  a: ['href', 'name'],
  img: ['src', 'alt', 'border', 'hspace', 'vspace'],
  font: ['face', 'size'],
  ol: ['start', 'type', 'reversed'],
  ul: ['type'],
  li: ['value', 'type'],
  table: ['border', 'cellpadding', 'cellspacing', 'summary', 'frame', 'rules', 'background'],
  td: ['colspan', 'rowspan', 'nowrap', 'scope', 'headers', 'background', 'abbr'],
  th: ['colspan', 'rowspan', 'nowrap', 'scope', 'headers', 'background', 'abbr'],
  tr: ['background'],
  col: ['span'],
  colgroup: ['span'],
  blockquote: ['type'],
  hr: ['size', 'noshade'],
  time: ['datetime'],
  details: ['open'],
  del: ['datetime'],
  ins: ['datetime'],
  bdo: ['dir']
}

const CSS_PROPS = new Set([
  'background', 'background-color', 'background-image', 'background-position', 'background-repeat', 'background-size',
  'border', 'border-bottom', 'border-bottom-color', 'border-bottom-left-radius', 'border-bottom-right-radius',
  'border-bottom-style', 'border-bottom-width', 'border-collapse', 'border-color', 'border-left', 'border-left-color',
  'border-left-style', 'border-left-width', 'border-radius', 'border-right', 'border-right-color', 'border-right-style',
  'border-right-width', 'border-spacing', 'border-style', 'border-top', 'border-top-color', 'border-top-left-radius',
  'border-top-right-radius', 'border-top-style', 'border-top-width', 'border-width', 'box-sizing', 'caption-side',
  'clear', 'color', 'direction', 'display', 'empty-cells', 'float', 'font', 'font-family', 'font-size', 'font-style',
  'font-variant', 'font-weight', 'height', 'letter-spacing', 'line-height', 'list-style', 'list-style-position',
  'list-style-type', 'margin', 'margin-bottom', 'margin-left', 'margin-right', 'margin-top', 'max-height', 'max-width',
  'min-height', 'min-width', 'opacity', 'outline', 'overflow', 'overflow-wrap', 'padding', 'padding-bottom',
  'padding-left', 'padding-right', 'padding-top', 'table-layout', 'text-align', 'text-decoration',
  'text-decoration-color', 'text-decoration-line', 'text-decoration-style', 'text-indent', 'text-transform',
  'unicode-bidi', 'vertical-align', 'visibility', 'white-space', 'width', 'word-break', 'word-spacing', 'word-wrap'
])

// Image functions other than url() can load remote images; drop them all.
const BAD_CSS_VALUE = /expression\s*\(|javascript:|vbscript:|behavior\s*:|-moz-binding|@import|image-set|cross-fade|element\(|\\/i
const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i
const LINK_SCHEMES = /^(https?:|mailto:)/i

const XHTML = 'http://www.w3.org/1999/xhtml'

// options:
//   cid(contentId) -> URL of the part, or null
//   showImages     load remote (https:) images
//   origin         the app origin for img-src (location.origin by default)
//   theme          { background, text, link, dark } from the app theme
// Returns { doc, remoteImages, cids, ownColors } where doc is the srcdoc
// string, remoteImages counts hidden remote images, cids lists used content
// ids and ownColors tells whether the message sets any colour itself.
//
// Colour rule: a message that sets no colours of its own (no color,
// background or bgcolor anywhere) is shown in the theme's colours, dark
// themes included. A message that sets any colour is shown as its sender
// designed it, on a white page with black default text, because its colours
// assume one: dark text it sets then never lands on a dark background.
export function cleanHtml(html, options = {}) {
  const { cid = () => null, showImages = false } = options
  const origin = options.origin ?? (typeof location !== 'undefined' ? location.origin : '')
  const state = { remote: 0, cids: new Set(), cid, showImages, origin, colors: false }

  const parsed = new DOMParser().parseFromString(String(html ?? ''), 'text/html')
  const css = []
  for (const st of parsed.querySelectorAll('style')) css.push(cleanCss(st.textContent || '', state))
  const body = parsed.body || parsed.documentElement
  cleanChildren(body, state)
  const bodyAttrs = cleanBodyAttrs(body, state)
  const palette = state.colors ? LIGHT : themePalette(options.theme)

  const doc = '<!doctype html><html><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(readerCsp({ showImages, origin }))}">` +
    '<meta name="referrer" content="no-referrer">' +
    '<base target="_blank">' +
    `<style>${BASE_CSS}${paletteCss(palette)}</style>` +
    css.filter(Boolean).map(c => `<style>${c}</style>`).join('') +
    `</head><body><div class="bm-msg"${bodyAttrs}>${body.innerHTML}</div></body></html>`
  return { doc, remoteImages: state.remote, cids: [...state.cids], ownColors: state.colors }
}

const LIGHT = Object.freeze({ background: '#ffffff', text: '#000000', link: '#0645ad', quote: '#800000', dark: false })
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*)?\))$/i

// The theme's colours, each checked to be a plain colour value; anything
// else falls back to the light page.
export function themePalette(theme) {
  if (!theme) return LIGHT
  const pick = (v, d) => (typeof v === 'string' && SAFE_COLOR.test(v.trim()) ? v.trim() : d)
  return {
    background: pick(theme.background, LIGHT.background),
    text: pick(theme.text, LIGHT.text),
    link: pick(theme.link, LIGHT.link),
    quote: pick(theme.quote, LIGHT.quote),
    dark: !!theme.dark
  }
}

function paletteCss(p) {
  return `:root{color-scheme:${p.dark ? 'dark' : 'light'}}` +
    `html,body,.bm-msg{background:${p.background};color:${p.text}}a{color:${p.link}}` +
    `blockquote[type=cite]{color:${p.quote}}`
}

export function readerCsp({ showImages = false, origin = '' } = {}) {
  const img = ['data:', origin, showImages ? 'https:' : ''].filter(Boolean).join(' ')
  return `default-src 'none'; img-src ${img}; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'`
}

const BASE_CSS = [
  // No default 8px body margin: the reader sizes the frame to the content, and
  // a margin it does not see would add a scrollbar. The message's own CSS
  // cannot bring it back. The gap is padding on the .bm-msg wrapper, which
  // the measured height includes.
  'html,body{margin:0!important;padding:0!important;border:0!important}',
  'body{display:flow-root;font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}',
  '.bm-msg{display:flow-root;padding:12px}',
  // Images shrink to fit a narrow window. cleanImg gives each image with a
  // width and height its own aspect-ratio, so it never squashes.
  'img{max-width:100%!important;height:auto}',
  'pre{white-space:pre-wrap}',
  'blockquote[type=cite]{margin:0 0 0 .5em;padding-left:.75em;border-left:2px solid currentColor}',
  'img[data-bm-blocked]{display:inline-block;min-width:24px;min-height:24px;border:1px dashed #999;background:#f4f4f4;color:#666;font-size:12px}'
].join('')

function escapeAttr(v) {
  return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function cleanChildren(parent, state) {
  for (const node of [...parent.childNodes]) {
    if (node.nodeType === 3) continue // text
    if (node.nodeType !== 1) { node.remove(); continue } // comments, processing instructions
    const tag = node.localName ? node.localName.toLowerCase() : ''
    if ((node.namespaceURI && node.namespaceURI !== XHTML) || DROP_TAGS.has(tag)) {
      node.remove()
      continue
    }
    cleanChildren(node, state)
    if (!ALLOWED_TAGS.has(tag)) {
      // Unknown or unwanted wrapper (form, html, body, custom tags): keep the text.
      node.replaceWith(...node.childNodes)
      continue
    }
    cleanAttrs(node, tag, state)
  }
}

function cleanAttrs(el, tag, state) {
  const allowed = TAG_ATTRS[tag] || []
  for (const attr of [...el.attributes]) {
    const name = attr.name.toLowerCase()
    if (!GLOBAL_ATTRS.has(name) && !allowed.includes(name)) el.removeAttribute(attr.name)
  }
  if (['color', 'bgcolor', 'background'].some(a => el.hasAttribute(a))) state.colors = true
  if (el.hasAttribute('style')) {
    const style = cleanStyle(el.getAttribute('style'), state)
    if (style) el.setAttribute('style', style)
    else el.removeAttribute('style')
  }
  if (el.hasAttribute('background')) {
    const u = imageUrl(el.getAttribute('background'), state)
    if (u) el.setAttribute('background', u)
    else el.removeAttribute('background')
  }
  if (tag === 'a') cleanLink(el)
  if (tag === 'img') cleanImg(el, state)
}

function cleanLink(a) {
  const href = (a.getAttribute('href') || '').trim()
  if (href && LINK_SCHEMES.test(href)) {
    a.setAttribute('href', href)
    a.setAttribute('target', '_blank')
    a.setAttribute('rel', 'noopener noreferrer')
  } else {
    a.removeAttribute('href')
  }
}

function cleanImg(img, state) {
  const src = (img.getAttribute('src') || '').trim()
  const u = imageUrl(src, state)
  if (u) {
    img.setAttribute('src', u)
    keepRatio(img)
    return
  }
  img.removeAttribute('src')
  if (/^https?:/i.test(src)) {
    img.setAttribute('data-bm-blocked', '')
    if (!img.getAttribute('alt')) img.setAttribute('alt', '')
  } else if (!img.getAttribute('alt')) {
    img.remove()
  }
}

// An image with a width and height in px (attributes or inline style) keeps
// that shape when max-width shrinks it: height follows the width through
// aspect-ratio, whatever height the message's CSS sets. The declared ratio,
// not the picture's own, so a 1x20 spacer stays 1x20.
function keepRatio(img) {
  const style = img.getAttribute('style') || ''
  const decl = name => {
    const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(style)
    return m ? m[1] : null
  }
  const w = pixels(decl('width') ?? img.getAttribute('width'))
  const h = pixels(decl('height') ?? img.getAttribute('height'))
  if (!w || !h) return
  img.setAttribute('style', `${style ? `${style}; ` : ''}height: auto !important; aspect-ratio: ${w} / ${h}`)
}

// "600", "600px" or "600.5px" -> a number; 0 for anything else (%, em, auto).
function pixels(v) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(String(v ?? ''))
  return m ? Number(m[1]) : 0
}

// The URL an image may load from, or null. Counts hidden remote images.
function imageUrl(raw, state) {
  const v = String(raw || '').trim().replace(/^['"]|['"]$/g, '').trim()
  if (!v) return null
  if (/^cid:/i.test(v)) {
    let id = v.slice(4)
    try { id = decodeURIComponent(id) } catch { /* keep as is */ }
    id = id.replace(/^<|>$/g, '')
    const url = state.cid(id)
    if (!url) return null
    state.cids.add(id)
    return url
  }
  if (DATA_IMAGE.test(v)) return v.replace(/\s+/g, '')
  if (/^https?:/i.test(v)) {
    if (state.showImages) return /^https:/i.test(v) ? v : null
    state.remote++
    return null
  }
  return null
}

function cleanBodyAttrs(body, state) {
  const out = []
  const bg = body.getAttribute && body.getAttribute('bgcolor')
  if (bg && /^#?[0-9a-z]{3,20}$/i.test(bg)) { out.push(`background:${bg}`); state.colors = true }
  const text = body.getAttribute && body.getAttribute('text')
  if (text && /^#?[0-9a-z]{3,20}$/i.test(text)) { out.push(`color:${text}`); state.colors = true }
  const style = body.getAttribute && cleanStyle(body.getAttribute('style') || '', state)
  if (style) out.push(style)
  return out.length ? ` style="${escapeAttr(out.join(';'))}"` : ''
}

// Splits "a: b; c: url(x;y)" at semicolons outside quotes and parentheses.
function splitDecls(text) {
  const out = []
  let cur = ''
  let depth = 0
  let quote = ''
  for (const c of text) {
    if (quote) { if (c === quote) quote = ''; cur += c; continue }
    if (c === '"' || c === "'") { quote = c; cur += c; continue }
    if (c === '(') depth++
    if (c === ')') depth = Math.max(0, depth - 1)
    if (c === ';' && depth === 0) { out.push(cur); cur = ''; continue }
    cur += c
  }
  out.push(cur)
  return out
}

// One inline style attribute or one CSS rule body.
export function cleanStyle(text, state) {
  const keep = []
  for (const decl of splitDecls(String(text || '').replace(/\/\*[\s\S]*?\*\//g, ''))) {
    const i = decl.indexOf(':')
    if (i < 0) continue
    const prop = decl.slice(0, i).trim().toLowerCase()
    let value = decl.slice(i + 1).trim()
    if (!CSS_PROPS.has(prop) || !value || BAD_CSS_VALUE.test(value) || /[<>]/.test(value)) continue
    if (/url\s*\(/i.test(value)) {
      let ok = true
      value = value.replace(/url\s*\(\s*([^)]*?)\s*\)/gi, (m, u) => {
        const url = imageUrl(u, state)
        if (!url) { ok = false; return m }
        return `url("${url.replace(/["\\\n\r]/g, '')}")`
      })
      if (!ok) continue
    }
    if (prop === 'color' || prop.startsWith('background')) state.colors = true
    keep.push(`${prop}: ${value}`)
  }
  return keep.join('; ')
}

// A <style> element: keeps plain rules and @media blocks. Drops @import,
// @font-face and other at-rules, and any declaration cleanStyle drops.
export function cleanCss(text, state) {
  const src = String(text || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--|-->/g, '')
  return cleanRules(src, state, 0)
}

function cleanRules(src, state, depth) {
  let out = ''
  let i = 0
  while (i < src.length) {
    const open = src.indexOf('{', i)
    const semi = src.indexOf(';', i)
    if (semi >= 0 && (open < 0 || semi < open)) { i = semi + 1; continue } // @import x; @charset x;
    if (open < 0) break
    const selector = src.slice(i, open).trim()
    const close = matchBrace(src, open)
    const inner = src.slice(open + 1, close)
    i = close + 1
    if (selector.startsWith('@')) {
      if (/^@media\b/i.test(selector) && depth < 3 && !/[<>{}\\]/.test(selector)) {
        const rules = cleanRules(inner, state, depth + 1)
        if (rules) out += `${selector}{${rules}}`
      }
      continue
    }
    if (!selector || /[<\\]|javascript:/i.test(selector)) continue
    const body = cleanStyle(inner, state)
    if (body) out += `${selector}{${body}}`
  }
  return out.replace(/<\/style/gi, '')
}

function matchBrace(s, open) {
  let depth = 0
  for (let j = open; j < s.length; j++) {
    if (s[j] === '{') depth++
    else if (s[j] === '}' && --depth === 0) return j
  }
  return s.length
}
