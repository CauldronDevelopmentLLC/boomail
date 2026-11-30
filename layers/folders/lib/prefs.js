// Folder display prefs written by the Folders section: list.threadFolders,
// folders.collapsed, folders.unseenNotify and folders.unseenType. Each write
// saves the whole section, keeping every other entry.
//
// core's $prefs.set takes the whole section and only updates $prefs.get once
// the server has saved it. Two quick changes to one section (collapse a
// folder, then pick an unseen count) would both start from the old section,
// and the second would undo the first. So writes here run one at a time, and
// each builds its value from the section as it is when its turn comes.

// The list with path added (on) or removed, order kept.
export function toggled(list, path, on) {
  const rest = list.filter(p => p !== path)
  return on ? [...rest, path] : rest
}

const toPlain = v => JSON.parse(JSON.stringify(v))
let queue = Promise.resolve()

// change: an object of keys to set, or a function (current section) -> that object.
export function savePrefs($prefs, section, change) {
  const job = queue.catch(() => {}).then(() => {
    const current = toPlain($prefs.get(section))
    const patch = typeof change === 'function' ? change(current) : change
    return $prefs.set(section, { ...current, ...patch })
  })
  queue = job
  return job
}
