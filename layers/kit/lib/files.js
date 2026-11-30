// File helpers for BmFileDrop and BmFileChip.

// 1536 -> "1.5 KB". Units of 1024, like most mail clients.
export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`
}

// Same rules as <input accept>: ".pdf", "image/*", "text/plain", comma-separated.
export function acceptMatches(file, accept) {
  if (!accept) return true
  const name = (file.name || '').toLowerCase()
  const type = (file.type || '').toLowerCase()
  return accept.split(',').map(a => a.trim().toLowerCase()).filter(Boolean).some(a => {
    if (a.startsWith('.')) return name.endsWith(a)
    if (a.endsWith('/*')) return type.startsWith(a.slice(0, -1))
    return type === a
  })
}

// Pasted images often all arrive as "image.png". Give each a unique name.
export function namePasted(file, i = 0) {
  if (file.name && !/^image\.\w+$/i.test(file.name)) return file
  const ext = (file.type.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '')
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
  const name = `pasted-${stamp}${i ? '-' + (i + 1) : ''}.${ext}`
  try {
    return new File([file], name, { type: file.type, lastModified: file.lastModified })
  } catch {
    return file
  }
}
