// @vitest-environment happy-dom
// BmMarkdown and its parser: the Markdown we support, citations through the
// slot, and hostile input that must stay text.
import { mount } from '@vue/test-utils'
import { h } from 'vue'
import { describe, expect, it } from 'vitest'
import BmMarkdown from '#layers/kit/components/BmMarkdown.vue'
import { MAX_LIST_DEPTH, parseInline, parseMarkdown } from '#layers/kit/lib/markdown.js'

const md = (source, slots) => mount(BmMarkdown, { props: { source }, slots })
const chip = { citation: ({ ref }) => h('span', { class: 'chip', 'data-ref': ref }, 'chip') }
const plain = segs => segs.map(s => s.text ?? `[[${s.ref}]]`).join('')

// Every element BmMarkdown may create. Anything else came from the source.
const ALLOWED = new Set(['DIV', 'P', 'PRE', 'CODE', 'STRONG', 'EM', 'UL', 'OL', 'LI', 'SPAN'])
function onlyAllowed(w) {
  for (const el of w.element.querySelectorAll('*')) {
    expect(ALLOWED.has(el.tagName), el.tagName).toBe(true)
    for (const a of el.attributes) expect(/^(class|start|tabindex|data-v-|data-ref)/.test(a.name), a.name).toBe(true)
  }
}

describe('parseInline', () => {
  it('reads bold, italic and both', () => {
    expect(parseInline('a **b** *c* ***d*** __e__ _f_')).toEqual([
      { kind: 'text', text: 'a ', bold: false, italic: false },
      { kind: 'text', text: 'b', bold: true, italic: false },
      { kind: 'text', text: ' ', bold: false, italic: false },
      { kind: 'text', text: 'c', bold: false, italic: true },
      { kind: 'text', text: ' ', bold: false, italic: false },
      { kind: 'text', text: 'd', bold: true, italic: true },
      { kind: 'text', text: ' ', bold: false, italic: false },
      { kind: 'text', text: 'e', bold: true, italic: false },
      { kind: 'text', text: ' ', bold: false, italic: false },
      { kind: 'text', text: 'f', bold: false, italic: true }
    ])
  })

  it('nests italic in bold', () => {
    const s = parseInline('**a *b* c**')
    expect(s.map(x => [x.text, x.bold, x.italic])).toEqual([['a ', true, false], ['b', true, true], [' c', true, false]])
  })

  it('leaves snake_case, lone stars and unclosed marks alone', () => {
    expect(parseInline('my_file_name.txt')).toEqual([{ kind: 'text', text: 'my_file_name.txt', bold: false, italic: false }])
    expect(plain(parseInline('2 * 3 * 4'))).toBe('2 * 3 * 4')
    expect(parseInline('2 * 3 * 4').every(s => !s.italic)).toBe(true)
    expect(plain(parseInline('**open only'))).toBe('**open only')
  })

  it('reads code spans literally', () => {
    expect(parseInline('run `a **b** [[x/1/2]]` now')[1]).toEqual({ kind: 'code', text: 'a **b** [[x/1/2]]' })
    expect(parseInline('``a ` b``')).toEqual([{ kind: 'code', text: 'a ` b' }])
    expect(plain(parseInline('a `b'))).toBe('a `b')
  })

  it('reads citations', () => {
    expect(parseInline('see [[INBOX/1700000000/88231]].')).toEqual([
      { kind: 'text', text: 'see ', bold: false, italic: false },
      { kind: 'ref', ref: 'INBOX/1700000000/88231' },
      { kind: 'text', text: '.', bold: false, italic: false }
    ])
    expect(parseInline('[[ ]] [[a\nb]]').some(s => s.kind === 'ref')).toBe(false)
  })

  it('shows links and images as plain text with the URL', () => {
    expect(plain(parseInline('[docs](https://example.org/x)'))).toBe('docs (https://example.org/x)')
    expect(plain(parseInline('![logo](https://example.org/a.png "Logo")'))).toBe('logo (https://example.org/a.png)')
    expect(plain(parseInline('[https://e.org](https://e.org)'))).toBe('https://e.org')
    expect(plain(parseInline('[not a link] (x)'))).toBe('[not a link] (x)')
  })

  it('honors backslash escapes', () => {
    expect(plain(parseInline('\\*not\\* \\[[x]]'))).toBe('*not* [[x]]')
  })
})

describe('parseMarkdown', () => {
  it('splits paragraphs on blank lines and keeps line breaks', () => {
    const b = parseMarkdown('one\ntwo\n\nthree')
    expect(b.map(x => x.type)).toEqual(['p', 'p'])
    expect(plain(b[0].inline)).toBe('one\ntwo')
  })

  it('reads ordered and unordered lists with nesting', () => {
    const [list] = parseMarkdown('3. a\n4. b\n   - c\n   - d\n5. e')
    expect(list).toMatchObject({ type: 'list', ordered: true, start: 3 })
    expect(list.items).toHaveLength(3)
    expect(list.items[1].children[0]).toMatchObject({ ordered: false })
    expect(list.items[1].children[0].items.map(i => plain(i.inline))).toEqual(['c', 'd'])
  })

  it('reads fenced code blocks, also unclosed ones', () => {
    expect(parseMarkdown('```js\n**a**\n  <b>\n```\nafter')).toEqual([
      { type: 'code', text: '**a**\n  <b>' },
      { type: 'p', heading: false, inline: [{ kind: 'text', text: 'after', bold: false, italic: false }] }
    ])
    expect(parseMarkdown('~~~\nrest')).toEqual([{ type: 'code', text: 'rest' }])
  })

  it('makes headings bold paragraphs and drops rules', () => {
    const b = parseMarkdown('## Title ##\n\n---\n\ntext')
    expect(b).toHaveLength(2)
    expect(b[0]).toMatchObject({ heading: true, inline: [{ text: 'Title', bold: true }] })
  })

  it('caps list nesting', () => {
    const src = Array.from({ length: 50 }, (_, i) => ' '.repeat(i * 2) + '- x').join('\n')
    let depth = 0
    let list = parseMarkdown(src)[0]
    while (list) {
      depth++
      list = list.items.at(-1).children[0]
    }
    expect(depth).toBe(MAX_LIST_DEPTH)
  })
})

describe('BmMarkdown', () => {
  it('renders the supported Markdown', () => {
    const w = md('Hi **there** *you* `x`\n\n- one\n- two\n\n2. a\n\n```\ncode\n```')
    expect(w.find('p strong').text()).toBe('there')
    expect(w.find('p em').text()).toBe('you')
    expect(w.find('p code').text()).toBe('x')
    expect(w.findAll('ul li').map(l => l.text())).toEqual(['one', 'two'])
    expect(w.find('ol').attributes('start')).toBe('2')
    expect(w.find('pre code').text()).toBe('code')
    expect(w.find('pre').attributes('tabindex')).toBe('0')
  })

  it('renders citations through the slot, in paragraphs and lists', () => {
    const w = md('See [[INBOX/1/2]].\n\n- a [[Sent/3/4]]\n  - b [[Lists/5/6]]', chip)
    expect(w.findAll('.chip').map(c => c.attributes('data-ref'))).toEqual(['INBOX/1/2', 'Sent/3/4', 'Lists/5/6'])
    expect(w.text()).not.toContain('[[')
  })

  it('shows citations as text without the slot', () => {
    const w = md('See [[INBOX/1/2]].')
    expect(w.text()).toBe('See [[INBOX/1/2]].')
  })

  it('updates when the source grows (streaming)', async () => {
    const w = md('**Hel')
    expect(w.text()).toBe('**Hel')
    await w.setProps({ source: '**Hello**' })
    expect(w.find('strong').text()).toBe('Hello')
  })
})

describe('BmMarkdown with hostile input', () => {
  const HOSTILE = [
    '<script>alert(1)</script>',
    '<img src=x onerror="alert(1)">',
    '<a href="javascript:alert(1)">x</a>',
    '[click](javascript:alert(1))',
    '![x](https://evil.example/track.png)',
    '![x](javascript:alert(1))',
    '<iframe src="https://evil.example"></iframe>',
    '<style>body { display: none }</style>',
    '**<b onmouseover=alert(1)>x</b>**',
    '`<svg onload=alert(1)>`',
    '```html\n<script>alert(1)</script>\n```',
    '- <img src=x onerror=alert(1)>',
    '[[<img src=x onerror=alert(1)>]]',
    '&lt;script&gt; &amp; &#x3C;'
  ]

  for (const source of HOSTILE) {
    it(`keeps ${JSON.stringify(source)} as text`, () => {
      const w = md(source, chip)
      onlyAllowed(w)
      expect(w.find('script, img, a, iframe, style, svg, b').exists()).toBe(false)
      for (const el of w.element.querySelectorAll('*')) expect(el.getAttributeNames().some(a => /^(on|href|src)/i.test(a))).toBe(false)
    })
  }

  it('keeps raw HTML visible as text', () => {
    const w = md('<script>alert(1)</script> &amp;')
    expect(w.text()).toBe('<script>alert(1)</script> &amp;')
  })

  it('shows a javascript: link as text, never a live link', () => {
    const w = md('[click](javascript:alert(1))')
    expect(w.find('a').exists()).toBe(false)
    expect(w.text()).toContain('click (javascript:alert(1')
  })

  it('never loads an image', () => {
    const w = md('![pixel](https://evil.example/p.png)')
    expect(w.find('img').exists()).toBe(false)
    expect(w.text()).toBe('pixel (https://evil.example/p.png)')
  })

  it('survives deeply nested input', () => {
    const lists = Array.from({ length: 2000 }, (_, i) => ' '.repeat(i) + '- x').join('\n')
    const quotes = '>'.repeat(20000) + ' x'
    const marks = '**a *'.repeat(5000) + 'x' + '* a**'.repeat(5000)
    const brackets = '['.repeat(20000) + ']'.repeat(20000) + '('.repeat(20000)
    for (const source of [lists, quotes, marks, brackets]) {
      const w = md(source, chip)
      onlyAllowed(w)
      w.unmount()
    }
    expect(md(lists).findAll('ul').length).toBeLessThanOrEqual(MAX_LIST_DEPTH)
  })

  it('parses very long and pathological input in linear time', () => {
    const inputs = [
      'word **bold** *it* `code` [[INBOX/1/2]] [l](u) '.repeat(20000),
      '`'.repeat(1) + ' `` '.repeat(50000),
      '[['.repeat(100000),
      '[a]('.repeat(100000),
      '*a '.repeat(100000),
      '_'.repeat(200000),
      'x'.repeat(1000000),
      '- a\n'.repeat(50000)
    ]
    for (const source of inputs) {
      const t = performance.now()
      parseMarkdown(source)
      expect(performance.now() - t, source.slice(0, 20)).toBeLessThan(2000)
    }
  })

  it('renders a long answer', () => {
    const source = Array.from({ length: 300 }, (_, i) => `Point ${i} is **bold** [[INBOX/1/${i}]]`).join('\n\n')
    const w = md(source, chip)
    expect(w.findAll('p')).toHaveLength(300)
    expect(w.findAll('.chip')).toHaveLength(300)
  })

  it('accepts an empty source', () => {
    expect(md('').text()).toBe('')
    expect(parseMarkdown(undefined)).toEqual([])
  })
})
