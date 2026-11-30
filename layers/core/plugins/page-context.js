// this.$pageContext (shared/page-context.js). Layers that publish or read
// it from a plugin declare dependsOn: ['core:page-context'].
import { pageContext } from '../stores/page-context.js'

export default defineNuxtPlugin({
  name: 'core:page-context',
  setup() {
    return { provide: { pageContext } }
  }
})
