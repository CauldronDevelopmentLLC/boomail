// A search result page that matches shared/api/mail.js page.

const flags = { seen: false, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }

export function row(uid, extra = {}) {
  return {
    uid,
    from: [{ name: `Sender ${uid}`, address: `s${uid}@example.com` }],
    to: [{ name: '', address: 'test@example.com' }],
    cc: [],
    subject: `Subject ${uid}`,
    date: '2026-11-01T10:00:00.000Z',
    size: 2048,
    flags: { ...flags },
    depth: 0,
    ...extra
  }
}

export function resultPage({ folder = 'INBOX', page = 1, size = 10, total = 25 } = {}) {
  const first = (page - 1) * size
  const n = Math.max(0, Math.min(size, total - first))
  return {
    folder, uidValidity: 1, total, page, size, threaded: false,
    messages: Array.from({ length: n }, (_, i) => row(1000 - first - i))
  }
}

export const folderTree = {
  delimiter: '.',
  folders: [
    { path: 'INBOX', name: 'INBOX', parent: null, level: 0, role: 'inbox', total: 3, unseen: 1, subscribed: true, noSelect: false },
    { path: 'INBOX.Lists', name: 'Lists', parent: 'INBOX', level: 1, role: null, total: 0, unseen: 0, subscribed: true, noSelect: true },
    { path: 'INBOX.Lists.FSB', name: 'FSB', parent: 'INBOX.Lists', level: 2, role: null, total: 4, unseen: 0, subscribed: true, noSelect: false }
  ]
}
