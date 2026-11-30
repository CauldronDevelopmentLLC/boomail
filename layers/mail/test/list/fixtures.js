// Test data for the folder tree and the message list.

const FLAGS = { seen: true, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }

function folder(path, name, parent, level, role, total, unseen, extra = {}) {
  return { path, name, parent, level, role, total, unseen, subscribed: true, noSelect: false, ...extra }
}

export const TREE = {
  delimiter: '.',
  folders: [
    folder('INBOX', 'INBOX', null, 0, 'inbox', 4120, 3),
    folder('INBOX.Drafts', 'Drafts', 'INBOX', 1, 'drafts', 2, 0),
    folder('INBOX.Sent', 'Sent', 'INBOX', 1, 'sent', 900, 0),
    folder('INBOX.Trash', 'Trash', 'INBOX', 1, 'trash', 40, 0),
    folder('Spam', 'Spam', null, 0, 'spam', 12, 12),
    folder('Lists', 'Lists', null, 0, null, 0, 0, { noSelect: true }),
    folder('Lists.FSB', 'FSB', 'Lists', 1, null, 20, 4),
    folder('Lists.IEEE', 'IEEE', 'Lists', 1, null, 9, 1),
    folder('Projects', 'Projects', null, 0, null, 5, 0),
    folder('Biz', 'Biz', null, 0, null, 7, 0)
  ]
}

export function row(uid, extra = {}) {
  return {
    uid,
    from: [{ name: `Sender ${uid}`, address: `s${uid}@example.com` }],
    to: [{ name: '', address: 'me@example.com' }],
    cc: [],
    subject: `Message ${uid}`,
    date: '2026-11-10T10:00:00Z',
    size: 2048,
    flags: { ...FLAGS },
    depth: 0,
    attachment: false,
    ...extra
  }
}

// A mail.list stub over n rows numbered n..1 (desc).
export function listStub(n, calls = []) {
  return q => {
    calls.push(q)
    const all = Array.from({ length: n }, (_, i) => row(n - i))
    const start = (q.page - 1) * q.size
    return { folder: q.folder, uidValidity: 1, total: n, page: q.page, size: q.size, threaded: q.thread, messages: all.slice(start, start + q.size) }
  }
}
