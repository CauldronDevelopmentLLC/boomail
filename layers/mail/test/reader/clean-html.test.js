// @vitest-environment happy-dom
// The HTML cleaner keeps only allowed tags, attributes and CSS.

import { describe, it, expect } from 'vitest'
import PostalMime from 'postal-mime'
import { cleanHtml, cleanStyle, cleanCss, readerCsp, READER_SANDBOX, themePalette } from '../../utils/clean-html.js'
import { luminance } from '../../lib/reader/format.js'
import { fixture } from '../fixtures/index.js'

const ORIGIN = 'https://mail.example'
const clean = (html, o = {}) => cleanHtml(html, { origin: ORIGIN, ...o })
const body = doc => doc.slice(doc.indexOf('<body'))
const parse = doc => new DOMParser().parseFromString(doc, 'text/html')
const state = () => ({ remote: 0, cids: new Set(), cid: () => null, showImages: false, origin: ORIGIN })

describe('cleanHtml', () => {
  it('removes scripts, event handlers and javascript: links', () => {
    const { doc } = clean('<p onclick="x()">Hi<script>alert(1)</script></p><a href="javascript:alert(1)">x</a><a href=" JaVaScRiPt:alert(1)">y</a>')
    expect(doc).not.toMatch(/<script|onclick|javascript:/i)
    expect(body(doc)).toContain('<p>Hi</p>')
  })

  it('removes meta refresh, base, link, forms and frames', () => {
    const { doc } = clean('<meta http-equiv="refresh" content="0;url=https://x"><base href="https://x/"><link rel=stylesheet href="https://x/a.css">' +
      '<form action="https://x"><input name=p><button>Go</button><textarea>t</textarea><select><option>o</option></select>Text</form>' +
      '<iframe src="https://x"></iframe><frameset><frame src="x"></frameset><object data="x"></object><embed src="x">')
    const b = body(doc)
    expect(b).not.toMatch(/<(meta|base|link|form|input|button|textarea|select|iframe|frame|object|embed)\b/i)
    expect(b).toContain('Text')
    // The only meta tags are ours.
    expect(doc.match(/<meta[^>]*>/g)).toHaveLength(3)
    expect(doc).not.toMatch(/refresh/i)
  })

  it('removes SVG and MathML', () => {
    const { doc } = clean('<svg onload="x()"><circle r="1"></circle></svg><math><mi>x</mi></math><p>ok</p>')
    expect(body(doc)).not.toMatch(/svg|math|circle|onload|<mi/i)
    expect(body(doc)).toContain('<p>ok</p>')
  })

  it('opens links in a new tab without the opener or referrer', () => {
    const d = parse(clean('<a href="https://example.org/" target="_self">x</a><a href="mailto:a@b.c">m</a><a href="ftp://x">f</a>').doc)
    const [a, m, f] = d.querySelectorAll('a')
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toBe('noopener noreferrer')
    expect(m.getAttribute('href')).toBe('mailto:a@b.c')
    expect(f.hasAttribute('href')).toBe(false)
  })

  it('hides remote images until Show images', () => {
    const html = '<img src="https://t.example/p.gif" alt="pixel"><img src="http://t.example/q.gif"><p style="background:url(https://t.example/bg.png)">x</p>'
    const hidden = clean(html)
    expect(hidden.remoteImages).toBe(3)
    expect(hidden.doc).not.toContain('t.example')
    expect(parse(hidden.doc).querySelectorAll('img[data-bm-blocked]')).toHaveLength(2)

    const shown = clean(html, { showImages: true })
    expect(shown.remoteImages).toBe(0)
    expect(shown.doc).toContain('src="https://t.example/p.gif"')
    expect(shown.doc).not.toContain('http://t.example/q.gif')
    expect(parse(shown.doc).querySelector('p').getAttribute('style')).toBe('background: url("https://t.example/bg.png")')
  })

  it('rewrites cid: images to part URLs', () => {
    const r = clean('<img src="cid:logo@x"><img src="cid:missing@x" alt="gone">', {
      cid: id => (id === 'logo@x' ? '/api/message/part?folder=INBOX&uid=1&part=1.2' : null)
    })
    const imgs = parse(r.doc).querySelectorAll('img')
    expect(imgs[0].getAttribute('src')).toBe('/api/message/part?folder=INBOX&uid=1&part=1.2')
    expect(imgs[1].hasAttribute('src')).toBe(false)
    expect(r.cids).toEqual(['logo@x'])
  })

  it('keeps data: images but not data: HTML', () => {
    const r = clean('<img src="data:image/png;base64,iVBORw0KGgo="><img src="data:text/html;base64,PHNjcmlwdD4=" alt="x">')
    const imgs = parse(r.doc).querySelectorAll('img')
    expect(imgs[0].getAttribute('src')).toMatch(/^data:image\/png/)
    expect(imgs[1].hasAttribute('src')).toBe(false)
  })

  it('keeps tables, fonts and quotes', () => {
    const r = clean('<table border="1" cellpadding="2" onmouseover="x"><tr><td bgcolor="#eee" colspan="2">c</td></tr></table><font color="red" face="Arial">f</font><blockquote type="cite">q</blockquote>')
    const b = body(r.doc)
    expect(b).toContain('<table border="1" cellpadding="2">')
    expect(b).toContain('<td bgcolor="#eee" colspan="2">c</td>')
    expect(b).toContain('<font color="red" face="Arial">f</font>')
    expect(b).toContain('<blockquote type="cite">q</blockquote>')
  })

  it('zeroes the body margin and pads an inner wrapper', () => {
    const d = parse(clean('<body style="margin: 30px; color: red"><p>x</p></body>').doc)
    const css = [...d.querySelectorAll('style')][0].textContent
    expect(css).toContain('html,body{margin:0!important;padding:0!important')
    expect(css).toContain('.bm-msg{display:flow-root;padding:12px}')
    const wrap = d.body.firstElementChild
    expect(wrap.className).toBe('bm-msg')
    expect(wrap.querySelector('p').textContent).toBe('x')
    // The message's own body style goes on the wrapper, never on <body>.
    expect(d.body.getAttribute('style')).toBe(null)
    expect(wrap.getAttribute('style')).toContain('color: red')
  })

  it('puts a strict CSP in the document', () => {
    const d = parse(clean('<p>x</p>').doc)
    const csp = d.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
    expect(csp).toBe(`default-src 'none'; img-src data: ${ORIGIN}; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'`)
    expect(readerCsp({ showImages: true, origin: ORIGIN })).toContain(`img-src data: ${ORIGIN} https:`)
  })

  it('cleans the hostile fixture', async () => {
    const email = await PostalMime.parse(fixture('html-hostile.eml'))
    const r = clean(email.html)
    expect(r.doc).not.toMatch(/<script|onload|onclick|javascript:|expression\(|evil\.example|<form|<iframe|<object|<embed|<svg|position/i)
    expect(r.doc).toContain('A safe link')
    expect(r.doc).toContain('Quoted HTML')
    expect(r.remoteImages).toBeGreaterThanOrEqual(3)
  })

  it('never names allow-scripts in the sandbox', () => {
    expect(READER_SANDBOX).not.toMatch(/allow-scripts/)
    expect(READER_SANDBOX.split(' ')).toEqual(['allow-same-origin', 'allow-popups', 'allow-popups-to-escape-sandbox'])
  })
})

describe('CSS', () => {
  it('keeps allowed properties only', () => {
    expect(cleanStyle('color: red; position: fixed; top: 0; font-weight: bold', state())).toBe('color: red; font-weight: bold')
  })
  it('drops expressions, behaviors and remote url()', () => {
    const s = state()
    expect(cleanStyle('width: expression(alert(1)); behavior: url(x.htc); background: url(https://x/y.png) red', s)).toBe('')
    expect(s.remote).toBe(1)
  })
  it('drops @import and @font-face, keeps @media', () => {
    const css = cleanCss('@import url(https://x/a.css); @font-face { font-family: X; src: url(https://x/f.woff) } p { color: red; position: absolute } @media (max-width: 600px) { td { display: block } }', state())
    expect(css).toBe('p{color: red}@media (max-width: 600px){td{display: block}}')
  })
  it('drops image-set, cross-fade and element()', () => {
    for (const v of [
      'background: image-set("https://t.example/x.png" 1x)',
      'background-image: -webkit-image-set(url(https://t.example/x.png) 1x)',
      'background-image: cross-fade(url(a.png), url(b.png), 50%)',
      'background: element(#x)',
      'background: IMAGE-SET("https://t.example/x.png" 1x) red'
    ]) expect(cleanStyle(v, state()), v).toBe('')
    expect(clean('<p style="background: image-set(&quot;https://t.example/x.png&quot; 1x)">x</p>').doc).not.toContain('t.example')
    expect(cleanCss('p { background-image: image-set("https://t.example/x.png" 1x); color: red }', state())).toBe('p{color: red}')
  })

  it('cannot close the style element', () => {
    const css = cleanCss('p { color: red } </style><script>alert(1)</script> b { color: blue }', state())
    expect(css).not.toMatch(/<\/style|<script/i)
  })
})

describe('theme colours', () => {
  const DARK = { background: '#1e1e1e', text: '#e6e6e6', link: '#8ab4f8', quote: '#c08080', dark: true }
  const css = doc => [...parse(doc).querySelectorAll('style')][0].textContent

  it('mail without colours of its own follows the theme', () => {
    const r = clean('<p>Plain words</p>', { theme: DARK })
    expect(r.ownColors).toBe(false)
    expect(css(r.doc)).toContain(':root{color-scheme:dark}')
    expect(css(r.doc)).toContain('html,body,.bm-msg{background:#1e1e1e;color:#e6e6e6}')
    expect(css(r.doc)).toContain('a{color:#8ab4f8}')
  })

  it('mail that sets colours keeps a light page, so its text stays readable', () => {
    for (const html of [
      '<p style="color: #333">Dark text, no background</p>',
      '<font color="navy">x</font>',
      '<table bgcolor="#eeeeee"><tr><td>x</td></tr></table>',
      '<body text="#000000"><p>x</p></body>',
      '<style>p { color: black }</style><p>x</p>'
    ]) {
      const r = clean(html, { theme: DARK })
      expect(r.ownColors, html).toBe(true)
      expect(css(r.doc), html).toContain(':root{color-scheme:light}')
      expect(css(r.doc), html).toContain('html,body,.bm-msg{background:#ffffff;color:#000000}')
    }
  })

  it('without a theme the page is light', () => {
    expect(css(clean('<p>x</p>').doc)).toContain('html,body,.bm-msg{background:#ffffff;color:#000000}')
  })

  it('accepts only plain colour values from the theme', () => {
    const p = themePalette({ background: 'red;}</style><script>', text: 'rgb(1, 2, 3)', link: 'url(x)', dark: true })
    expect(p).toMatchObject({ background: '#ffffff', text: 'rgb(1, 2, 3)', link: '#0645ad', dark: true })
  })

  it('computes luminance', () => {
    expect(luminance('#000')).toBe(0)
    expect(luminance('#ffffff')).toBeCloseTo(1)
    expect(luminance('blue')).toBe(null)
  })
})

describe('images keep their shape', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo='
  const img = html => parse(clean(html).doc).querySelector('img')

  it('gives an image with a width and height its aspect-ratio and height auto', () => {
    const style = img(`<img src="${PNG}" width="600" height="300" alt="a">`).getAttribute('style')
    expect(style).toBe('height: auto !important; aspect-ratio: 600 / 300')
  })

  it('reads px sizes from the inline style before the attributes', () => {
    const style = img(`<img src="${PNG}" width="10" height="10" style="width: 640px; height:320px" alt="a">`).getAttribute('style')
    expect(style).toMatch(/height: auto !important; aspect-ratio: 640 \/ 320$/)
    // max-width and min-height are not width and height.
    expect(img(`<img src="${PNG}" style="max-width: 50px; min-height: 9px" height="20" alt="a">`).getAttribute('style')).not.toMatch(/aspect-ratio/)
  })

  it('keeps a spacer image its declared shape', () => {
    expect(img(`<img src="${PNG}" width="1" height="20" alt="">`).getAttribute('style')).toBe('height: auto !important; aspect-ratio: 1 / 20')
  })

  it('leaves images without both sizes in px, and blocked images, alone', () => {
    expect(img(`<img src="${PNG}" width="50%" height="300" alt="a">`).hasAttribute('style')).toBe(false)
    expect(img(`<img src="${PNG}" width="600" alt="a">`).hasAttribute('style')).toBe(false)
    expect(img('<img src="https://t.example/a.png" width="600" height="300" alt="a">').hasAttribute('style')).toBe(false)
  })

  it('caps every image at the frame width', () => {
    expect(clean('<p>x</p>').doc).toContain('img{max-width:100%!important;height:auto}')
  })
})
