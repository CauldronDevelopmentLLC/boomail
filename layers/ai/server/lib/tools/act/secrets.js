// Finds text that looks like a secret, so memory_write can refuse it:
// passwords, one-time codes, card numbers (Luhn), IBANs (mod 97), account
// numbers, API keys and private keys. Errs on the side of refusing; the user
// can still edit memory by hand in Options › AI.

const PASSWORD = /\b(pass(?:word|wd|phrase|code)?|pwd|pin|passwort|kennwort|mot de passe|contraseña|salasana|parola d'ordine)\b\s*(?:is|was|=|:|->|ist|est|è|on)\s*\S+/i
const OTP = /\b(?:(?:verification|confirmation|security|auth(?:entication)?|login|sign[- ]?in|access|one[- ]?time|sms)\s*(?:code|pin|number|token|password|passcode)|otp|2fa|mfa|tan|pin)\s*(?:is|=|:|->)?\s*\d{4,8}\b/i
const ACCOUNT = /\b(?:account|acct|routing|sort[- ]code|bsb|aba|konto(?:nummer)?)\s*(?:no\.?|number|num|nr\.?|#)?\s*(?:is|=|:|->)?\s*[A-Z]{0,4}\d[\d -]{4,}\d/i
const API_KEYS = [
  /\b(?:sk|pk|rk)[-_](?:live|test|or|proj|ant|v1)?[-_]?[A-Za-z0-9_-]{16,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:api[_ -]?key|secret|token|bearer|access[_ -]?key|client[_ -]?secret)\b\s*(?:is|=|:)?\s*["']?[A-Za-z0-9_\-./+=]{12,}/i
]
// A long random-looking token: 32+ characters with lower, upper and digits.
const RANDOM = /(?<![A-Za-z0-9_/-])(?=[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_/-]))(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{32,}/

function luhn(digits) {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48
    if (i % 2) { d *= 2; if (d > 9) d -= 9 }
    sum += d
  }
  return sum % 10 === 0
}

function hasCardNumber(text) {
  for (const m of text.matchAll(/(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g)) {
    const digits = m[0].replace(/\D/g, '')
    if (digits.length >= 13 && digits.length <= 19 && !/^(\d)\1+$/.test(digits) && luhn(digits)) return true
  }
  return false
}

function ibanOk(iban) {
  const s = iban.slice(4) + iban.slice(0, 4)
  let rest = 0
  for (const ch of s) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55)
    for (const d of v) rest = (rest * 10 + Number(d)) % 97
  }
  return rest === 1
}

function hasIban(text) {
  for (const m of text.toUpperCase().matchAll(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/g)) {
    const iban = m[0].replace(/ /g, '')
    if (iban.length >= 15 && iban.length <= 34 && ibanOk(iban)) return true
  }
  return false
}

// The kind of secret the text seems to hold, or null.
export function findMemorySecret(text) {
  const t = String(text ?? '')
  if (!t) return null
  if (PASSWORD.test(t)) return 'a password'
  if (OTP.test(t)) return 'a one-time or security code'
  if (hasCardNumber(t)) return 'a card number'
  if (hasIban(t)) return 'an IBAN'
  if (ACCOUNT.test(t)) return 'an account number'
  if (API_KEYS.some(re => re.test(t)) || RANDOM.test(t)) return 'an API key or token'
  return null
}
