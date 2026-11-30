// Signed out: every page but /login goes to /login. Signed in: /login goes
// to the mail view. replace, so Back does not return to a signed-out page.
import { href } from '#shared/routes.js'

export default defineNuxtRouteMiddleware(async to => {
  const { $session } = useNuxtApp()
  const loggedIn = await $session.ready()
  const login = href('login')
  if (to.path === login) {
    if (loggedIn) return navigateTo(href('mail'), { replace: true })
    return
  }
  if (!loggedIn) return navigateTo(login, { replace: true })
})
