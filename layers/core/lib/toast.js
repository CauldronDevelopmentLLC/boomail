// this.$toast(message, { kind, timeout, action: { label, icon, run } }).
// Core's CoreToasts component shows toast.items with BmToast.

export function createToast({ reactive = x => x, max = 5 } = {}) {
  let next = 1
  const items = reactive([])

  const toast = (message, { kind = 'info', timeout = 5000, action = null } = {}) => {
    const item = { id: next++, message: String(message), kind, timeout, action }
    items.push(item)
    while (items.length > max) items.shift()
    return item.id
  }
  toast.items = items
  toast.close = id => {
    const i = items.findIndex(x => x.id === id)
    if (i >= 0) items.splice(i, 1)
  }
  toast.run = async id => {
    const item = items.find(x => x.id === id)
    toast.close(id)
    await item?.action?.run?.()
  }
  toast.clear = () => items.splice(0, items.length)
  return toast
}
