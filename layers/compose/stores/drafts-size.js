// Size math for the 40 MB send limit. No imports, so the server routes and
// the browser use the same numbers.
//
// Postfix message_size_limit is 40,960,000 bytes. Attachments go out as
// base64 in 76-character lines with CRLF, which adds about 37%.

export const MAX_BYTES = 40960000

// Room for the headers and MIME part headers of one message.
export const HEADER_BYTES = 4096
// Each attachment adds its own part headers.
export const PART_BYTES = 400

// Bytes of n bytes of data after base64 with 76-character lines.
export function base64Size(n) {
  const chars = Math.ceil(n / 3) * 4
  return chars + Math.ceil(chars / 76) * 2
}

// UTF-8 length of a string.
export function utf8Size(text) {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++ } else n += 3
  }
  return n
}

// The encoded size of a whole message: the body text and the attachment
// sizes (raw bytes). Plain ASCII text goes out as it is; other text may be
// base64, so count it that way.
export function messageSize(body = '', attachmentSizes = []) {
  const textBytes = utf8Size(body)
  // eslint-disable-next-line no-control-regex
  const text = /^[\x00-\x7f]*$/.test(body) ? textBytes : base64Size(textBytes)
  return HEADER_BYTES + text + attachmentSizes.reduce((sum, n) => sum + PART_BYTES + base64Size(n), 0)
}

// "9.8 MB", "340 KB", "12 B". A megabyte here is 1,024,000 bytes, the way
// Postfix writes its limits, so the limit reads "40 MB".
export const MB = 1024000
export const KB = 1024

export function formatSize(n) {
  if (n >= MB) return `${(n / MB).toFixed(1).replace(/\.0$/, '')} MB`
  if (n >= KB) return `${Math.round(n / KB)} KB`
  return `${n} B`
}
