// A Sieve checker for the fake SieveStore (RFC 5228 grammar plus the
// extensions Dovecot Pigeonhole has). It finds the mistakes CHECKSCRIPT
// finds most often: bad syntax, unbalanced braces, unknown commands and
// tests, and extensions used without require.
//
//   checkSieve(text) -> { ok, errors: [{ line, message }] }

const EXTENSIONS = new Set([
  'fileinto', 'reject', 'ereject', 'envelope', 'encoded-character', 'vacation', 'vacation-seconds', 'imap4flags',
  'relational', 'comparator-i;ascii-numeric', 'comparator-i;ascii-casemap', 'comparator-i;octet', 'regex', 'body',
  'copy', 'mailbox', 'variables', 'include', 'date', 'index', 'subaddress', 'editheader', 'spamtest', 'spamtestplus',
  'virustest', 'enotify', 'duplicate', 'environment', 'mime', 'foreverypart', 'extracttext', 'special-use', 'ihave'
])

// Commands: [extension or null, needs a block?]
const COMMANDS = {
  require: [null], if: [null, true], elsif: [null, true], else: [null, true], stop: [null], keep: [null],
  discard: [null], redirect: [null], fileinto: ['fileinto'], reject: ['reject'], ereject: ['ereject'],
  vacation: ['vacation'], setflag: ['imap4flags'], addflag: ['imap4flags'], removeflag: ['imap4flags'],
  set: ['variables'], include: ['include'], return: ['include'], global: ['include'], notify: ['enotify'],
  addheader: ['editheader'], deleteheader: ['editheader'], foreverypart: ['foreverypart', true], break: ['foreverypart']
}

const TESTS = {
  address: null, allof: null, anyof: null, envelope: 'envelope', exists: null, false: null, header: null, not: null,
  size: null, true: null, body: 'body', hasflag: 'imap4flags', date: 'date', currentdate: 'date',
  mailboxexists: 'mailbox', string: 'variables', duplicate: 'duplicate', spamtest: 'spamtest', virustest: 'virustest',
  environment: 'environment', valid_notify_method: 'enotify', notify_method_capability: 'enotify',
  specialuse_exists: 'special-use', ihave: 'ihave'
}

const TAGS = {
  regex: 'regex', copy: 'copy', create: 'mailbox', count: 'relational', value: 'relational', flags: 'imap4flags',
  index: 'index', last: 'index', user: 'subaddress', detail: 'subaddress', specialuse: 'special-use'
}

class SieveSyntax extends Error {
  constructor(line, message) { super(message); this.line = line }
}

function tokenize(text) {
  const out = []
  let i = 0
  let line = 1
  const n = text.length
  while (i < n) {
    const c = text[i]
    if (c === '\n') { line++; i++; continue }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue }
    if (c === '#') { while (i < n && text[i] !== '\n') i++; continue }
    if (c === '/' && text[i + 1] === '*') {
      const start = line
      const end = text.indexOf('*/', i + 2)
      if (end < 0) throw new SieveSyntax(start, 'The comment is not closed.')
      for (let k = i; k < end; k++) if (text[k] === '\n') line++
      i = end + 2
      continue
    }
    if (c === '"') {
      const start = line
      let v = ''
      i++
      for (;;) {
        if (i >= n) throw new SieveSyntax(start, 'The string is not closed.')
        const ch = text[i]
        if (ch === '\\') { v += text[i + 1] || ''; i += 2; continue }
        if (ch === '"') { i++; break }
        if (ch === '\n') line++
        v += ch
        i++
      }
      out.push({ t: 'string', v, line: start })
      continue
    }
    const ml = /^text:[ \t]*(#[^\n]*)?\r?\n/.exec(text.slice(i, i + 200))
    if (ml) {
      const start = line
      i += ml[0].length
      line++
      let v = ''
      for (;;) {
        if (i >= n) throw new SieveSyntax(start, 'The text: block has no closing dot line.')
        const nl = text.indexOf('\n', i)
        const ln = text.slice(i, nl < 0 ? n : nl).replace(/\r$/, '')
        i = nl < 0 ? n : nl + 1
        line++
        if (ln === '.') break
        v += (ln.startsWith('..') ? ln.slice(1) : ln) + '\n'
      }
      out.push({ t: 'string', v, line: start })
      continue
    }
    if (c === ':') {
      const m = /^:([A-Za-z_][A-Za-z0-9_]*)/.exec(text.slice(i))
      if (!m) throw new SieveSyntax(line, 'A tag needs a name after ":".')
      out.push({ t: 'tag', v: m[1].toLowerCase(), line })
      i += m[0].length
      continue
    }
    const num = /^(\d+)([KMGkmg])?/.exec(text.slice(i, i + 30))
    if (num) { out.push({ t: 'number', v: num[0], line }); i += num[0].length; continue }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i, i + 200))
    if (id) { out.push({ t: 'id', v: id[0].toLowerCase(), line }); i += id[0].length; continue }
    if ('[](){},;'.includes(c)) { out.push({ t: c, line }); i++; continue }
    throw new SieveSyntax(line, `Unexpected character "${c}".`)
  }
  out.push({ t: 'eof', line })
  return out
}

function parse(tokens) {
  let p = 0
  const peek = () => tokens[p]
  const next = () => tokens[p++]
  const expect = (t, what) => {
    const k = next()
    if (k.t !== t) throw new SieveSyntax(k.line, `Expected ${what}${k.t === 'eof' ? ' before the end of the script' : ''}.`)
    return k
  }

  function stringList() {
    const open = next()
    const items = []
    for (;;) {
      const k = next()
      if (k.t !== 'string') throw new SieveSyntax(k.line || open.line, 'A string list holds only strings.')
      items.push(k.v)
      const sep = next()
      if (sep.t === ']') break
      if (sep.t !== ',') throw new SieveSyntax(sep.line, 'Expected "," or "]" in the string list.')
    }
    return items
  }

  function args() {
    const list = []
    for (;;) {
      const k = peek()
      if (k.t === 'tag') { next(); list.push({ kind: 'tag', v: k.v, line: k.line }) } else if (k.t === 'number') { next(); list.push({ kind: 'number', v: k.v }) } else if (k.t === 'string') { next(); list.push({ kind: 'strings', v: [k.v] }) } else if (k.t === '[') list.push({ kind: 'strings', v: stringList() })
      else break
    }
    return list
  }

  function test() {
    const k = expect('id', 'a test')
    const node = { name: k.v, line: k.line, args: args(), tests: [] }
    if (peek().t === '(') {
      next()
      node.tests.push(test())
      while (peek().t === ',') { next(); node.tests.push(test()) }
      expect(')', '")" after the tests')
    } else if (peek().t === 'id') {
      node.tests.push(test())
    }
    return node
  }

  function commands(inBlock) {
    const list = []
    for (;;) {
      const k = peek()
      if (k.t === 'eof') {
        if (inBlock) throw new SieveSyntax(inBlock, 'The "{" here is never closed.')
        return list
      }
      if (k.t === '}') {
        if (!inBlock) throw new SieveSyntax(k.line, 'This "}" has no matching "{".')
        next()
        return list
      }
      const id = expect('id', 'a command')
      const cmd = { name: id.v, line: id.line, args: args(), tests: [], block: null }
      const nk = peek()
      if (nk.t === 'id') cmd.tests.push(test())
      else if (nk.t === '(') {
        next()
        cmd.tests.push(test())
        while (peek().t === ',') { next(); cmd.tests.push(test()) }
        expect(')', '")" after the tests')
      }
      const end = next()
      if (end.t === '{') cmd.block = commands(end.line)
      else if (end.t !== ';') throw new SieveSyntax(end.t === 'eof' ? id.line : end.line, `Expected ";" after ${id.v}.`)
      list.push(cmd)
    }
  }

  return commands(0)
}

export function checkSieve(text) {
  let tree
  try {
    tree = parse(tokenize(String(text ?? '')))
  } catch (e) {
    if (e instanceof SieveSyntax) return { ok: false, errors: [{ line: e.line || null, message: e.message }] }
    throw e
  }
  const errors = []
  const required = new Set()
  const err = (line, message) => errors.push({ line: line || null, message })
  const need = (ext, line, what) => {
    if (ext && !required.has(ext)) err(line, `${what} needs require "${ext}".`)
  }

  const checkTest = t => {
    if (!Object.hasOwn(TESTS, t.name)) return err(t.line, `Unknown test "${t.name}".`)
    need(TESTS[t.name], t.line, `The test ${t.name}`)
    for (const a of t.args) if (a.kind === 'tag') need(TAGS[a.v], a.line, `:${a.v}`)
    if (['header', 'address', 'envelope'].includes(t.name) && t.args.filter(a => a.kind === 'strings').length < 2) {
      err(t.line, `The test ${t.name} needs a header list and a key list.`)
    }
    if (['allof', 'anyof'].includes(t.name) && !t.tests.length) err(t.line, `${t.name} needs a list of tests.`)
    if (t.name === 'not' && t.tests.length !== 1) err(t.line, 'not needs one test.')
    t.tests.forEach(checkTest)
  }

  const walk = (list, top) => {
    let prev = null
    let started = false
    for (const c of list) {
      if (!Object.hasOwn(COMMANDS, c.name)) {
        err(c.line, `Unknown command "${c.name}".`)
      } else if (c.name === 'require') {
        if (!top || started) err(c.line, 'require must come before every other command.')
        const names = c.args.filter(a => a.kind === 'strings').flatMap(a => a.v)
        if (!names.length) err(c.line, 'require needs a list of extensions.')
        for (const x of names) {
          if (!EXTENSIONS.has(x.toLowerCase())) err(c.line, `Unknown extension "${x}".`)
          required.add(x.toLowerCase())
        }
      } else {
        started = true
        const [ext, needsBlock] = COMMANDS[c.name]
        need(ext, c.line, `The command ${c.name}`)
        for (const a of c.args) if (a.kind === 'tag') need(TAGS[a.v], a.line, `:${a.v}`)
        if (['elsif', 'else'].includes(c.name) && !(prev && ['if', 'elsif'].includes(prev.name))) {
          err(c.line, `${c.name} must follow if or elsif.`)
        }
        if (['if', 'elsif'].includes(c.name) && c.tests.length !== 1) err(c.line, `${c.name} needs one test.`)
        if (needsBlock && !c.block) err(c.line, `${c.name} needs a block in braces.`)
        if (!needsBlock && c.block) err(c.line, `${c.name} cannot have a block.`)
        if (['fileinto', 'redirect'].includes(c.name) && !c.args.some(a => a.kind === 'strings')) {
          err(c.line, `${c.name} needs a folder or address.`)
        }
        c.tests.forEach(checkTest)
        if (c.block) walk(c.block, false)
      }
      prev = c
    }
  }
  walk(tree, true)
  return { ok: errors.length === 0, errors }
}
