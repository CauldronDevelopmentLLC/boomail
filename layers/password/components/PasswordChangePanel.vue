<template lang="pug">
form.password-panel(novalidate @submit.prevent="submit")
  //- No heading: the options host shows the section title (Password).
  p.intro {{ $t('password.intro') }}
  bm-input.field(
    v-model="current"
    type="password"
    name="current"
    autocomplete="current-password"
    icon="lock"
    required
    :label="$t('password.current')"
    :error="errors.current"
    :disabled="busy"
  )
  bm-input.field(
    v-model="next"
    type="password"
    name="next"
    autocomplete="new-password"
    icon="lock"
    required
    :label="$t('password.next')"
    :hint="$t('password.hint', { min })"
    :error="errors.next"
    :disabled="busy"
  )
  bm-input.field(
    v-model="confirm"
    type="password"
    name="confirm"
    autocomplete="new-password"
    icon="lock"
    required
    :label="$t('password.confirm')"
    :error="errors.confirm"
    :disabled="busy"
  )
  p.form-error(v-if="errors.form" role="alert") {{ errors.form }}
  p.done(v-if="done" role="status") {{ $t('password.done') }}
  .actions
    bm-button(
      type="submit"
      icon="password"
      :label="$t('password.change')"
      :busy="busy"
    )
</template>

<script>
import { passwordProblem, PASSWORD_MIN, PASSWORD_MAX } from '../lib/policy.js'
import messages from '../lib/messages.js'

const empty = () => ({ current: '', next: '', confirm: '', form: '' })
const PARAMS = { min: PASSWORD_MIN, max: PASSWORD_MAX }
const fill = (text, p) => String(text).replace(/\{(\w+)\}/g, (m, k) => (k in p ? String(p[k]) : m))

// The server writes its errors from the English messages.js. The key whose
// English text the server sent, so the panel can show it in the UI language.
export function messageKey(text) {
  if (!text) return ''
  return Object.keys(messages).find(k => fill(messages[k], PARAMS) === text) || ''
}

export default {
  name: 'PasswordChangePanel',
  data() {
    return { current: '', next: '', confirm: '', busy: false, done: false, errors: empty(), min: PASSWORD_MIN }
  },
  watch: {
    current() { this.errors.current = '' },
    next() { this.errors.next = '' },
    confirm() { this.errors.confirm = '' }
  },
  methods: {
    weak(problem) {
      return this.$t(`password.weak.${problem}`, { min: PASSWORD_MIN, max: PASSWORD_MAX })
    },
    validate() {
      const errors = empty()
      if (!this.current) errors.current = this.$t('password.needCurrent')
      const problem = passwordProblem({ user: this.$session.user, current: this.current, next: this.next })
      if (problem) errors.next = this.weak(problem)
      else if (this.confirm !== this.next) errors.confirm = this.$t('password.mismatch')
      this.errors = errors
      return !errors.current && !errors.next && !errors.confirm
    },
    async submit() {
      if (this.busy) return
      this.done = false
      if (!this.validate()) return
      this.busy = true
      try {
        await this.$api.password.change({ current: this.current, next: this.next })
        this.current = this.next = this.confirm = ''
        this.done = true
        this.$toast(this.$t('password.done'), { kind: 'success' })
      } catch (err) {
        this.showError(err)
      } finally {
        this.busy = false
      }
    },
    // Server text the panel knows, in the UI language; else the API error text.
    known(err, prefix = '') {
      const key = messageKey(err?.message)
      return key && key.startsWith(prefix) ? this.$t(`password.${key}`, PARAMS) : ''
    },
    showError(err) {
      const errors = empty()
      const code = err?.code
      if (code === 'PASSWORD_WRONG') errors.current = this.$t('password.wrong')
      else if (code === 'PASSWORD_WEAK') {
        const problem = passwordProblem({ user: this.$session.user, current: this.current, next: this.next })
        errors.next = this.known(err, 'weak.') || (problem && this.weak(problem)) || this.$t.error(err) || this.weak('short')
      } else if (code === 'RATE_LIMITED') errors.form = this.$t('password.limited')
      else if (code === 'MAIL_SERVER') errors.form = this.known(err) || this.$t.error(err) || this.$t('password.busy')
      else if (code === 'BAD_REQUEST' && (err.field === 'current' || err.field === 'next')) errors[err.field] = this.$t.error(err)
      else if (code !== 'AUTH_REQUIRED') errors.form = this.$t('password.failed')
      this.errors = errors
    }
  }
}
</script>

<style lang="stylus" scoped>
.password-panel
  display flex
  flex-direction column
  gap 0.75rem
  max-width 28rem
  color var(--bm-text)

.intro
  margin 0
  color var(--bm-muted)

.form-error
  margin 0
  color var(--bm-error)

.done
  margin 0
  color var(--bm-success)

.actions
  display flex
  justify-content flex-start
  padding-top 0.25rem
</style>
