// Error codes shared by the API, the adapters and the UI.
// API error body: { error: { code, message, field? } } with the HTTP status below.

export const ERRORS = Object.freeze({
  BAD_REQUEST: 400, // the request does not match its schema; field names the first bad field
  CSRF: 403, // a state-changing request without the X-Boomail: 1 header
  AUTH_FAILED: 401, // wrong address or password at login
  AUTH_REQUIRED: 401, // no session, or the session expired
  FORBIDDEN: 403,
  NOT_FOUND: 404, // folder, message, part, upload or draft not found
  UIDVALIDITY_CHANGED: 409, // the folder changed under the client; reload the list
  FOLDER_EXISTS: 409,
  TOO_LARGE: 413, // upload or message over the size limit
  RATE_LIMITED: 429, // too many login tries (5 per 5 min per IP and per address)
  SENDER_REFUSED: 422, // the mail server refused the From address: the login does not own it
  RECIPIENT_REFUSED: 422, // the mail server refused a recipient; field is "to", "cc" or "bcc"
  SIEVE_ERROR: 422, // CHECKSCRIPT or PUTSCRIPT failed; field is "rules[n]" when known
  SIEVE_READONLY: 409, // the script was edited elsewhere; the editor opens read-only
  PASSWORD_WRONG: 422, // the current password is wrong
  PASSWORD_WEAK: 422, // the new password fails the policy
  MAIL_SERVER: 502, // IMAP, SMTP or ManageSieve failed or is unreachable
  SERVER_CAPABILITY: 502, // the IMAP server lacks a required capability
  // AI assistant (phase 4, plan #ai)
  AI_DISABLED: 403, // AI is off for the site (ai.json) or for this user (prefs ai.enabled)
  AI_KEY_MISSING: 409, // the user has no provider key saved
  AI_KEY_INVALID: 422, // the provider refused the key (on save, or 401 from the provider later)
  AI_PROVIDER: 502, // the provider failed, or no provider for the model allows data_collection deny
  AI_CREDIT: 402, // the provider says the key is out of credit (OpenRouter 402)
  AI_BUSY: 429, // the provider is rate limiting (OpenRouter 429); try again
  AI_TURN_RUNNING: 409, // this user already has a running turn or bulk job
  INTERNAL: 500
})

export const ERROR_CODES = Object.freeze(Object.keys(ERRORS))

export class BoomailError extends Error {
  // code: a key of ERRORS. field: optional request field. detail: extra data
  // for logs and tests, never sent to the browser. info: { address, reply },
  // sent to the browser so it can name a refused address and quote the mail
  // server's reply in the user's language.
  constructor(code, message, { field, detail, info, cause } = {}) {
    super(message || code, cause ? { cause } : undefined)
    if (!Object.hasOwn(ERRORS, code)) throw new Error(`Unknown error code ${code}`)
    this.name = 'BoomailError'
    this.code = code
    this.status = ERRORS[code]
    if (field !== undefined) this.field = field
    if (detail !== undefined) this.detail = detail
    if (info !== undefined) this.info = info
  }

  toBody() {
    const error = { code: this.code, message: this.message }
    if (this.field !== undefined) error.field = this.field
    if (this.info !== undefined) error.info = this.info
    return { error }
  }
}

export const isBoomailError = e => e instanceof BoomailError ||
  (e !== null && typeof e === 'object' && typeof e.code === 'string' && Object.hasOwn(ERRORS, e.code))
