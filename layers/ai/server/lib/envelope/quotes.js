// Cuts quoted replies and the signature from a plain text body, each to a
// one-line marker (plan #ai-envelope). read_message keeps them with
// quoted: true.
//
//   trimQuotesAndSignature(text) -> { text, quotedCut, signatureCut }
//
// Quotes: every run of "> " lines becomes one marker, with the attribution
// line before it ("On ... wrote:"), so inline answers between quotes stay.
// A top-posted reply loses everything from an "Original Message" line, or an
// Outlook header block ("From:" with "Sent:", or after a line of
// underscores). A forwarded message (postal-mime's "-----" block with
// From/Subject/Date/To) is content and stays.
// Signature: from the last "-- " line, when at most 20 lines follow it.
//
// The body comes before the maxChars cut, so it can be large and hostile:
// the work is linear in its length. Regexes are anchored at a line start and
// never followed by something that makes a long run backtrack; trailing
// space is cut with a loop.

export const QUOTE_MARKER = '[quoted text cut]'
export const SIGNATURE_MARKER = '[signature cut]'
const SIGNATURE_MAX_LINES = 20

const ORIGINAL = /^\s*-{2,}\s*(original message|ursprüngliche nachricht|messaggio originale|message d'origine|alkuperäinen viesti|原始邮件)\s*-{2,}\s*$/i
const WROTE = ['wrote', 'writes', 'schrieb', 'a écrit', 'ha scritto', 'kirjoitti', 'escribió', 'написал', '写道']
const QUOTED = /^\s*>/
const RULE = /^\s*_{10,}\s*$/

const isSpace = c => c === ' ' || c === '\t'
function trimEndSpaces(s) {
  let n = s.length
  while (n && isSpace(s[n - 1])) n--
  return n === s.length ? s : s.slice(0, n)
}
const blank = s => !s.trim()

// "On ... wrote:" -> 'line'; a line that is only "wrote:" -> 'word'; else null.
function attribution(line) {
  const t = trimEndSpaces(line)
  if (!t.endsWith(':')) return null
  const w = trimEndSpaces(t.slice(0, -1)).toLowerCase()
  const word = WROTE.find(x => w.endsWith(x))
  if (!word) return null
  return w.trimStart() === word ? 'word' : 'line'
}

function outlookBlockAt(lines, i) {
  if (!/^\s*\*?from:\*?\s+\S/i.test(lines[i])) return false
  const next = lines.slice(i + 1, i + 6)
  if (next.some(l => /^\s*\*?sent:\*?\s/i.test(l)) && next.some(l => /^\s*\*?(to|subject):\*?\s/i.test(l))) return true
  let p = i - 1
  while (p >= 0 && blank(lines[p])) p--
  return p >= 0 && RULE.test(lines[p])
}

export function trimQuotesAndSignature(input) {
  let lines = String(input ?? '').split('\n')
  let quotedCut = false
  let signatureCut = false

  // Top-posted reply: cut to the end.
  let textBefore = false
  for (let i = 0; i < lines.length; i++) {
    if (textBefore && (ORIGINAL.test(lines[i]) || outlookBlockAt(lines, i))) {
      let cut = i
      while (cut > 0 && (blank(lines[cut - 1]) || RULE.test(lines[cut - 1]))) cut--
      lines = [...lines.slice(0, cut), '', QUOTE_MARKER]
      quotedCut = true
      break
    }
    if (!blank(lines[i]) && !RULE.test(lines[i])) textBefore = true
  }

  // Runs of quoted lines, with their attribution.
  const out = []
  for (let i = 0; i < lines.length; i++) {
    if (!QUOTED.test(lines[i])) { out.push(lines[i]); continue }
    while (i + 1 < lines.length && (QUOTED.test(lines[i + 1]) || (blank(lines[i + 1]) && QUOTED.test(lines[i + 2] ?? '')))) i++
    // Drop blank lines and an attribution (one or two lines) before the run.
    while (out.length && blank(out[out.length - 1])) out.pop()
    const a = out.length ? attribution(out[out.length - 1]) : null
    if (a) {
      out.pop()
      if (a === 'word' && out.length && !blank(out[out.length - 1])) out.pop()
      while (out.length && blank(out[out.length - 1])) out.pop()
    }
    if (out.length) out.push('')
    out.push(QUOTE_MARKER)
    quotedCut = true
  }
  lines = out

  // Signature: the last "-- " line, up to the next marker or the end.
  for (let j = lines.length - 1; j >= 0; j--) {
    if (lines[j] !== '--' && lines[j] !== '-- ' && lines[j] !== '--\t') continue
    let end = j + 1
    while (end < lines.length && lines[end] !== QUOTE_MARKER) end++
    if (lines.slice(j + 1, end).filter(l => !blank(l)).length > SIGNATURE_MAX_LINES) break
    lines = [...lines.slice(0, j), SIGNATURE_MARKER, ...(end < lines.length ? ['', ...lines.slice(end)] : [])]
    signatureCut = true
    break
  }

  const text = lines.map(trimEndSpaces).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { text, quotedCut, signatureCut }
}
