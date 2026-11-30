// Chat Markdown -> plain data for BmMarkdown. Our own small parser: no
// packages, no HTML. The components render the result as Vue text nodes, so
// nothing in the source ever becomes markup.
//
// Blocks:  { type: 'p', heading, inline }   a paragraph (a # heading is a bold paragraph)
//          { type: 'code', text }            a fenced code block
//          { type: 'list', ordered, start, items: [{ inline, children: [list] }] }
// Inline:  { kind: 'text', text, bold, italic } | { kind: 'code', text } | { kind: 'ref', ref }
//
// Links show as "text (url)" in plain text and images as "alt (url)". Raw
// HTML stays text. Every step is linear in the input, also for hostile input.

export const MAX_LIST_DEPTH = 4
const MAX_REF = 1100
const MAX_LINK_TEXT = 1000
const MAX_URL = 2048
const MAX_EMPHASIS_LOOKBACK = 32

const PUNCT = /[!-/:-@[-`{-~]/
const isPunct = c => PUNCT.test(c)
const isSpace = c => c === undefined || /\s/.test(c)

const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/
const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(\S.*)$/

function indentOf(line) {
  let n = 0
  for (const c of line) {
    if (c === ' ') n++
    else if (c === '\t') n += 4 - (n % 4)
    else break
  }
  return n
}

// Remove up to n leading spaces (code block lines inside an indented fence).
function stripIndent(line, n) {
  let i = 0
  while (i < n && line[i] === ' ') i++
  return line.slice(i)
}

function isFenceClose(line, mark) {
  const t = line.trim()
  if (t.length < mark.length) return false
  for (const c of t) if (c !== mark[0]) return false
  return true
}

// ---, ***, ___ (with optional spaces): a thematic break. We draw nothing.
function isRule(line, indent) {
  if (indent > 3) return false
  const t = line.replace(/[ \t]/g, '')
  if (t.length < 3 || !'-*_'.includes(t[0])) return false
  for (const c of t) if (c !== t[0]) return false
  return true
}

// "# Title ##" -> "Title", or null when the line is not a heading.
function headingText(line, indent) {
  if (indent > 3) return null
  const t = line.trim()
  let n = 0
  while (n < t.length && t[n] === '#') n++
  if (n < 1 || n > 6 || (n < t.length && t[n] !== ' ' && t[n] !== '\t')) return null
  let text = t.slice(n).trim()
  let end = text.length
  while (end > 0 && text[end - 1] === '#') end--
  if (end === 0) text = ''
  else if (end < text.length && (text[end - 1] === ' ' || text[end - 1] === '\t')) text = text.slice(0, end).trimEnd()
  return text
}

function parseBlocks(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let para = null
  let stack = [] // open lists, outermost first: { list, indent, owner }
  let lastItem = null
  let blank = false

  const endPara = () => {
    if (para) blocks.push({ type: 'p', heading: false, text: para.join('\n') })
    para = null
  }
  const endList = () => {
    stack = []
    lastItem = null
  }

  const newList = (ordered, start, owner, indent) => {
    const list = { type: 'list', ordered, start, items: [] }
    owner.push(list)
    return { list, indent, owner }
  }

  const addItem = (indent, marker, text) => {
    const ordered = marker[0] >= '0' && marker[0] <= '9'
    const start = ordered ? parseInt(marker, 10) : 1
    let top = stack[stack.length - 1]
    if (!top) {
      stack = [newList(ordered, start, blocks, indent)]
    } else if (indent > top.indent + 1 && lastItem && stack.length < MAX_LIST_DEPTH) {
      stack.push(newList(ordered, start, lastItem.children, indent))
    } else {
      while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop()
      top = stack[stack.length - 1]
      if (top.list.ordered !== ordered) stack[stack.length - 1] = newList(ordered, start, top.owner, top.indent)
    }
    lastItem = { text, children: [] }
    stack[stack.length - 1].list.items.push(lastItem)
  }

  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]
    const fence = FENCE.exec(line)
    if (fence && !(fence[2][0] === '`' && fence[3].includes('`'))) {
      endPara()
      endList()
      const pad = indentOf(fence[1])
      const body = []
      for (n++; n < lines.length && !isFenceClose(lines[n], fence[2]); n++) body.push(stripIndent(lines[n], pad))
      blocks.push({ type: 'code', text: body.join('\n') })
      blank = false
      continue
    }
    if (!line.trim()) {
      endPara()
      blank = true
      continue
    }
    const indent = indentOf(line)
    if (isRule(line, indent)) {
      endPara()
      endList()
      blank = false
      continue
    }
    const heading = headingText(line, indent)
    if (heading !== null) {
      endPara()
      endList()
      if (heading) blocks.push({ type: 'p', heading: true, text: heading })
      blank = false
      continue
    }
    const item = LIST.exec(line)
    if (item) {
      endPara()
      addItem(indent, item[2], item[3].trim())
    } else if (lastItem && (!blank || indent >= 2)) {
      lastItem.text += '\n' + line.trim()
    } else {
      endList()
      ;(para ||= []).push(line.trim())
    }
    blank = false
  }
  endPara()
  return blocks
}

// Length of the run of ch at i.
function runLength(text, i, ch) {
  let n = 0
  while (text[i + n] === ch) n++
  return n
}

// Start of the next backtick run of exactly n after from, or -1.
function findCodeClose(text, from, n) {
  let k = text.indexOf('`', from)
  while (k !== -1) {
    const m = runLength(text, k, '`')
    if (m === n) return k
    k = text.indexOf('`', k + m)
  }
  return -1
}

function codeSpanText(raw) {
  const t = raw.replace(/\n/g, ' ')
  return t.length > 2 && t[0] === ' ' && t[t.length - 1] === ' ' && t.trim() ? t.slice(1, -1) : t
}

// Find the next index of needle at or after from, reusing the last answer:
// positions only grow, so the whole scan stays linear.
function nextFinder(text, needle) {
  let at = -2
  return from => {
    if (at === -1) return -1
    if (at < from) at = text.indexOf(needle, from)
    return at
  }
}

export function parseInline(text) {
  const toks = []
  let buf = ''
  const flush = () => {
    if (buf) toks.push({ t: 'text', v: buf })
    buf = ''
  }
  const noCodeClose = new Set()
  const nextRefClose = nextFinder(text, ']]')
  const nextBracket = nextFinder(text, ']')
  const nextParen = nextFinder(text, ')')
  const linkEnds = new Map() // index of "]" -> what replaces "](url)"

  // [text](url) starting at i: { close, end, url } or null.
  const link = i => {
    const close = nextBracket(i + 1)
    if (close === -1 || close - i - 1 > MAX_LINK_TEXT || text[close + 1] !== '(') return null
    const label = text.slice(i + 1, close)
    if (label.includes('[') || label.includes('\n')) return null
    const end = nextParen(close + 2)
    if (end === -1 || end - close - 2 > MAX_URL) return null
    const inside = text.slice(close + 2, end)
    if (inside.includes('\n')) return null
    let url = inside.trim().split(/\s/)[0]
    if (url[0] === '<' && url[url.length - 1] === '>') url = url.slice(1, -1)
    return { close, end, url: url && url !== label ? url : '' }
  }

  let i = 0
  while (i < text.length) {
    const c = text[i]
    const after = linkEnds.get(i)
    if (after) {
      linkEnds.delete(i)
      if (after.url) buf += ` (${after.url})`
      i = after.end + 1
      continue
    }
    if (c === '\\' && i + 1 < text.length && isPunct(text[i + 1])) {
      buf += text[i + 1]
      i += 2
      continue
    }
    if (c === '`') {
      const n = runLength(text, i, '`')
      if (!noCodeClose.has(n)) {
        const end = findCodeClose(text, i + n, n)
        if (end !== -1) {
          flush()
          toks.push({ t: 'code', v: codeSpanText(text.slice(i + n, end)) })
          i = end + n
          continue
        }
        noCodeClose.add(n)
      }
      buf += text.slice(i, i + n)
      i += n
      continue
    }
    if (c === '[' && text[i + 1] === '[') {
      const end = nextRefClose(i + 2)
      if (end > i + 2 && end - i - 2 <= MAX_REF) {
        const ref = text.slice(i + 2, end).trim()
        if (ref && !/[[\]\n]/.test(ref)) {
          flush()
          toks.push({ t: 'ref', v: ref })
          i = end + 2
          continue
        }
      }
    }
    if (c === '[' || (c === '!' && text[i + 1] === '[')) {
      const start = c === '!' ? i + 1 : i
      const l = link(start)
      if (l) {
        linkEnds.set(l.close, l)
        i = start + 1
        continue
      }
    }
    if (c === '*' || c === '_') {
      const n = runLength(text, i, c)
      const before = text[i - 1]
      const next = text[i + n]
      let open = !isSpace(next) && (!isPunct(next) || isSpace(before) || isPunct(before))
      let close = !isSpace(before) && (!isPunct(before) || isSpace(next) || isPunct(next))
      if (c === '_') {
        // snake_case and file_names stay as they are.
        const o = open && (!close || isPunct(before))
        close = close && (!open || isPunct(next))
        open = o
      }
      flush()
      toks.push({ t: 'delim', ch: c, n, open: n <= 3 && open, close: n <= 3 && close })
      i += n
      continue
    }
    buf += c
    i++
  }
  flush()

  // Pair delimiters: same character, same run length, innermost first.
  const stack = []
  for (const d of toks) {
    if (d.t !== 'delim') continue
    if (d.close) {
      let m = -1
      for (let s = stack.length - 1; s >= 0 && s >= stack.length - MAX_EMPHASIS_LOOKBACK; s--) {
        if (stack[s].ch === d.ch && stack[s].n === d.n) { m = s; break }
      }
      if (m !== -1) {
        stack[m].match = 1
        d.match = -1
        stack.length = m
        continue
      }
    }
    if (d.open) stack.push(d)
  }

  const segs = []
  let bold = 0
  let italic = 0
  const pushText = v => {
    const last = segs[segs.length - 1]
    const b = bold > 0
    const it = italic > 0
    if (last && last.kind === 'text' && last.bold === b && last.italic === it) last.text += v
    else segs.push({ kind: 'text', text: v, bold: b, italic: it })
  }
  for (const tok of toks) {
    if (tok.t === 'text') pushText(tok.v)
    else if (tok.t === 'code') segs.push({ kind: 'code', text: tok.v })
    else if (tok.t === 'ref') segs.push({ kind: 'ref', ref: tok.v })
    else if (!tok.match) pushText(tok.ch.repeat(tok.n))
    else {
      if (tok.n !== 2) italic += tok.match
      if (tok.n !== 1) bold += tok.match
    }
  }
  return segs
}

function finish(blocks) {
  for (const b of blocks) {
    if (b.type === 'list') {
      for (const item of b.items) {
        item.inline = parseInline(item.text)
        delete item.text
        finish(item.children)
      }
    } else if (b.type === 'p') {
      b.inline = parseInline(b.text)
      if (b.heading) for (const s of b.inline) if (s.kind === 'text') s.bold = true
      delete b.text
    }
  }
  return blocks
}

export function parseMarkdown(source) {
  return finish(parseBlocks(String(source ?? '')))
}
