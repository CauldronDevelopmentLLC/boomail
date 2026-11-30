<template lang="pug">
.login-page
  form.login(novalidate @submit.prevent="submit")
    //- The top bar's brand (ghost icon and name), larger.
    .brand
      core-brand.brand-mark(:icon-size="40")
      h1.title {{ $t('core.signIn') }}
    bm-input(
      ref="email"
      v-model="email"
      :label="$t('core.userName')"
      :hint="$t('core.userNameHint')"
      type="text"
      name="username"
      autocomplete="username"
      icon="user"
      required
      :error="emailError"
    )
    bm-input(
      v-model="password"
      :label="$t('core.password')"
      type="password"
      name="password"
      autocomplete="current-password"
      icon="lock"
      required
      :error="passwordError"
      @enter="submit"
    )
    p.error(v-if="error" role="alert") {{ error }}
    bm-button.submit(type="submit" icon="signIn" :label="$t('core.signIn')" :busy="busy")
</template>

<script>
import { href } from '#shared/routes.js'
import CoreBrand from '../components/CoreBrand.vue'

const MESSAGES = { AUTH_FAILED: 'core.loginFailed', RATE_LIMITED: 'core.rateLimited' }

// MAIL_SERVER: the server's text is English, so the client picks its own:
// the connection limit (server/lib/auth.js LIMIT_MESSAGE) or the plain text.
export function errorText(err, t) {
  if (MESSAGES[err?.code]) return t(MESSAGES[err.code])
  if (err?.code === 'MAIL_SERVER' || !err?.code) {
    return /^Too many open connections/.test(err?.message || '') ? t('core.tooManyConnections') : t('core.serverDown')
  }
  return t.error ? t.error(err) : (err?.message || t('core.serverDown'))
}

export default {
  components: { CoreBrand },
  data() {
    return { email: '', password: '', busy: false, error: '', emailError: '', passwordError: '' }
  },
  mounted() {
    this.$refs.email?.focus?.()
  },
  methods: {
    async submit() {
      if (this.busy) return
      this.error = ''
      this.emailError = this.email.trim() ? '' : this.$t('core.emailRequired')
      this.passwordError = this.password ? '' : this.$t('core.passwordRequired')
      if (this.emailError || this.passwordError) return
      this.busy = true
      try {
        await this.$session.login(this.email.trim(), this.password)
        this.password = ''
        await this.$router.replace(href('mail'))
      } catch (err) {
        this.error = errorText(err, this.$t)
        if (err?.code === 'BAD_REQUEST' && err.field === 'email') {
          this.emailError = this.$t('core.emailInvalid')
          this.error = ''
        }
      } finally {
        this.busy = false
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.login-page
  display flex
  align-items center
  justify-content center
  min-height 100%
  padding 1rem
  background var(--bm-background)

.login
  display flex
  flex-direction column
  gap 1rem
  width 100%
  max-width 22rem
  padding 2rem
  border 1px solid var(--bm-border)
  border-radius 3px
  background var(--bm-surface)
  color var(--bm-text)
  // Room for one-word labels in every language (Georgian მომხმარებელი).
  --bm-label-width 8rem
  @media (max-width: 699.98px)
    padding 1.25rem

.brand
  display flex
  flex-direction column
  align-items center
  gap 0.5rem

// 1.3em of 1.5rem: the name, like the top bar's, a size up.
.brand-mark
  font-size 1.5rem

.title
  margin 0
  font-size 1rem
  font-weight 600
  color var(--bm-muted)

.error
  margin 0
  color var(--bm-error)

.submit
  align-self stretch
</style>
