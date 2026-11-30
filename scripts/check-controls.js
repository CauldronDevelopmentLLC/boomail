// Rejects raw form controls outside the kit, buttons without an icon and
// buttons drawn differently from the kit's one button look. Reads the Pug
// templates of .vue files with pug-lexer and their Stylus styles (plan
// #spec-kit).
//   node scripts/check-controls.js [dir ...]     default: the whole repo
// Rules:
//   1. No button, input, select, textarea or dialog tag outside layers/kit/,
//      also not as component(is="button").
//   2. Every BmButton / bm-button and BmMenuButton / bm-menu-button has an
//      icon attribute (icon, :icon or v-bind:icon), in every layer.
//   3. Outside layers/kit/, no :deep() (::v-deep, >>>, /deep/) rule that
//      reaches into a kit button: .bm-button*, .bm-menu-button or
//      .bm-tabs__tab*. Hide labels on phones with the kit's
//      bm-compact-on-phone class instead.
//   4. Outside layers/kit/, no style rule that changes how a kit button
//      looks through a class put on it (bm-button.x, then .x { border ... }):
//      background, border, color, padding, height, width, font, line height,
//      shadow, outline, text decoration. Layout (margin, flex, display,
//      max-width, position) is fine.
//   5. Outside layers/kit/, no link (a, nuxt-link, router-link) whose class
//      says it is a button (btn, button, nav-item). Use bm-button with to.
//   6. Outside layers/kit/, a table tag is the direct child of bm-table
//      (BmTable), so every table has the kit's one table look.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import lex from 'pug-lexer'
import stylus from 'stylus'
import { ROOT, listFiles, argDirs } from './files.js'

export const RAW = new Set(['button', 'input', 'select', 'textarea', 'dialog'])
const NEEDS_ICON = new Set(['BmButton', 'bm-button', 'BmMenuButton', 'bm-menu-button'])
const ICON_ATTRS = new Set(['icon', ':icon', 'v-bind:icon'])
const KIT_BUTTONS = NEEDS_ICON
const LINKS = new Set(['a', 'nuxt-link', 'NuxtLink', 'router-link', 'RouterLink'])
const KIT_TABLES = new Set(['BmTable', 'bm-table'])
const BUTTONISH_CLASS = /(^|[-_])(btn|button|nav-item)([-_]|$)/i
// A deep selector that reaches a kit button's box or parts.
const DEEP = /(:deep\(|::v-deep|>>>|\/deep\/)[^{\n]*\.bm-(button|menu-button|tabs__tab)(?![\w-]*__list)/
// Properties that make up the button look (rule 4).
const LOOK = /^(background(-color|-image)?|border(-[a-z-]+)?|color|padding(-[a-z]+)?|(min-)?height|width|font(-[a-z]+)?|line-height|box-shadow|outline(-[a-z]+)?|text-decoration(-[a-z]+)?)$/

// The Pug source of each <template lang="pug"> block, with its first line.
export function pugTemplates(source) {
  const out = []
  const re = /<template\b([^>]*)>/g
  let m
  while ((m = re.exec(source))) {
    if (!/\blang\s*=\s*["']pug["']/.test(m[1])) continue
    const start = m.index + m[0].length
    // Match nested <template> tags (slots written in Pug do not use them, but be safe).
    let depth = 1, i = start
    const tag = /<\/?template\b[^>]*>/g
    tag.lastIndex = start
    let t
    while (depth && (t = tag.exec(source))) {
      depth += t[0].startsWith('</') ? -1 : 1
      i = t.index
    }
    const line = source.slice(0, start).split('\n').length
    out.push({ pug: source.slice(start, i), line })
    re.lastIndex = i
  }
  return out
}

// Static class names of a tag: .x shorthands and class="x y".
function staticClasses(classes, attrs) {
  const out = classes.map(c => c.val)
  const attr = attrs.find(a => a.name === 'class')
  if (attr && /^["'].*["']$/.test(String(attr.val))) out.push(...String(attr.val).slice(1, -1).split(/\s+/).filter(Boolean))
  return out
}

// Rule 1, 2, 5 and 6. buttonClasses collects the static classes put on kit
// buttons, for rule 4.
export function checkPug(pug, { inKit = false, buttonClasses = new Set() } = {}) {
  const problems = []
  const tokens = lex(pug)
  // The first tag of each nesting level, to find a tag's parent (rule 6).
  const lineTags = []
  let depth = 0
  let lineHasTag = false
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.type === 'indent' || tok.type === 'outdent' || tok.type === 'newline') {
      if (tok.type === 'indent') depth++
      else if (tok.type === 'outdent') depth--
      lineHasTag = false
      continue
    }
    if (tok.type !== 'tag') continue
    const parent = lineHasTag ? null : (depth > 0 ? lineTags[depth - 1] : undefined)
    if (!lineHasTag) {
      lineTags[depth] = tok.val
      lineTags.length = depth + 1
      lineHasTag = true
    }
    const attrs = []
    const classes = []
    for (let j = i + 1; j < tokens.length; j++) {
      const n = tokens[j]
      if (n.type === 'attribute') attrs.push(n)
      else if (n.type === 'class') classes.push(n)
      else if (!['start-attributes', 'end-attributes', 'id', '&attributes'].includes(n.type)) break
    }
    const line = tok.loc.start.line
    if (!inKit && RAW.has(tok.val)) {
      problems.push({ line, message: `Raw <${tok.val}> outside layers/kit. Use a kit widget.` })
    }
    if (!inKit && tok.val === 'component') {
      const is = attrs.find(a => a.name === 'is')
      const v = is && String(is.val).replace(/^["'`]|["'`]$/g, '')
      if (v && RAW.has(v)) problems.push({ line, message: `Raw <${v}> (component is) outside layers/kit. Use a kit widget.` })
    }
    if (!inKit && tok.val === 'table' && !KIT_TABLES.has(parent)) {
      problems.push({ line, message: 'A table outside bm-table. Put it directly inside bm-table for the kit table look.' })
    }
    if (NEEDS_ICON.has(tok.val) && !attrs.some(a => ICON_ATTRS.has(a.name))) {
      problems.push({ line, message: `${tok.val} without an icon. Every button has a lucide icon.` })
    }
    if (KIT_BUTTONS.has(tok.val)) for (const c of staticClasses(classes, attrs)) buttonClasses.add(c)
    if (!inKit && LINKS.has(tok.val)) {
      const c = staticClasses(classes, attrs).find(x => BUTTONISH_CLASS.test(x))
      if (c) problems.push({ line, message: `Link styled as a button (.${c}). Use bm-button with to.` })
    }
  }
  return problems
}

// The <style> blocks of a .vue file, with their first line.
export function styleBlocks(source) {
  const out = []
  const re = /<style\b[^>]*>([\s\S]*?)<\/style>/g
  let m
  while ((m = re.exec(source))) {
    const start = m.index + m[0].indexOf('>') + 1
    out.push({ text: m[1], line: source.slice(0, start).split('\n').length })
  }
  return out
}

// Rule 3 on the Stylus source, rule 4 on the compiled CSS. A block that does
// not compile (an import the check cannot find) gets rule 3 only.
export function checkStyle(text, { buttonClasses = new Set(), file = '' } = {}) {
  const problems = []
  text.split('\n').forEach((l, i) => {
    if (DEEP.test(l)) problems.push({ line: i + 1, message: 'A :deep() rule restyles a kit button. Use the kit (bm-compact-on-phone, size) instead.' })
  })
  if (!buttonClasses.size) return problems
  let css
  try {
    css = stylus(text).set('filename', file || 'x.styl').set('paths', file ? [dirname(join(ROOT, file))] : []).render()
  } catch {
    return problems
  }
  const has = (sel, c) => new RegExp(`\\.${c.replace(/[-]/g, '\\-')}(?![\\w-])`).test(sel)
  const found = new Map()
  for (const m of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const props = m[2].split(';').map(d => d.split(':')[0].trim()).filter(p => LOOK.test(p))
    if (!props.length) continue
    for (const sel of m[1].split(',')) {
      // The element the rule styles: the last compound selector.
      const last = sel.trim().split(/\s*[\s>+~]\s*/).pop()
      const c = [...buttonClasses].find(x => has(last, x))
      if (!c) continue
      if (!found.has(c)) found.set(c, new Set())
      for (const p of props) found.get(c).add(p)
    }
  }
  for (const [c, props] of found) {
    problems.push({ line: lineOf(text, c), message: `.${c} sets ${[...props].join(', ')} on a kit button. Buttons have one look; change the kit instead.` })
  }
  return problems
}

// The first line of the Stylus source that names .cls, else 1.
function lineOf(text, cls) {
  const i = text.split('\n').findIndex(l => new RegExp(`\\.${cls}(?![\\w-])`).test(l))
  return i < 0 ? 1 : i + 1
}

export function checkFile(rel, source) {
  const inKit = rel.split(/[\\/]/).slice(0, 2).join('/') === 'layers/kit'
  const problems = []
  const buttonClasses = new Set()
  for (const { pug, line } of pugTemplates(source)) {
    let found
    try {
      found = checkPug(pug, { inKit, buttonClasses })
    } catch (err) {
      found = [{ line: (err.line || 1), message: `Pug does not parse: ${err.msg || err.message}` }]
    }
    for (const p of found) problems.push({ file: rel, line: line + p.line - 1, message: p.message })
  }
  if (inKit) return problems
  for (const { text, line } of styleBlocks(source)) {
    for (const p of checkStyle(text, { buttonClasses, file: rel })) problems.push({ file: rel, line: line + p.line - 1, message: p.message })
  }
  return problems
}

function main() {
  const files = listFiles(argDirs()).filter(f => f.endsWith('.vue'))
  const problems = files.flatMap(f => checkFile(f, readFileSync(join(ROOT, f), 'utf8')))
  for (const p of problems) console.error(`${p.file}:${p.line}: ${p.message}`)
  if (problems.length) {
    console.error(`check-controls: ${problems.length} problem(s) in ${files.length} .vue file(s).`)
    process.exit(1)
  }
  console.log(`check-controls: ${files.length} .vue file(s) OK.`)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
