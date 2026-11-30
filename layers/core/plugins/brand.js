// The page title is the install's app name (runtime config public.appName,
// default BooMail). Notify adds the unseen count in front of it.
export default defineNuxtPlugin({
  name: 'core:brand',
  setup(nuxtApp) {
    const name = nuxtApp.$config?.public?.appName || 'BooMail'
    if (typeof document !== 'undefined') document.title = name
  }
})
