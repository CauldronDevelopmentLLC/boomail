// this.$toast(message, { kind, timeout, action }). CoreToasts shows them.
import { reactive } from 'vue'
import { createToast } from '../lib/toast.js'
import { onClear } from '../stores/reset.js'

export default defineNuxtPlugin({
  name: 'core:toast',
  setup() {
    const toast = createToast({ reactive })
    onClear(toast.clear)
    return { provide: { toast } }
  }
})
