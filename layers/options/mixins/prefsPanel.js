// Options API mixin for an options panel that edits prefs sections.
//
// The component defines:
//   fromPrefs()      -> the form object, built from this.$prefs.get(...)
//   toPrefs(form)    -> { section: value }. An object value is merged into the
//                       stored section, so keys the panel does not edit (such
//                       as display.theme) stay as they are. An array value
//                       replaces the section.
//   validate(form)   -> { field: message }, optional. Empty means valid.
//
// It gives: form, errors, busy, ready, dirty, load(), reset(), save().

const copy = v => JSON.parse(JSON.stringify(v))

// Error keys look like schema paths with the section first: "identities[0].email",
// "display.pageSize". A section check reports "[0].email" or "pageSize".
export function errorKey(section, field) {
  if (!field || field.startsWith(section)) return field
  return field.startsWith('[') ? section + field : `${section}.${field}`
}

// Field checks in shared/ give English text. For the fields the panels edit,
// show our own text in the UI language instead. key: an error key as above.
const FIELD_TEXT = {
  email: ['options.invalid.email'],
  replyTo: ['options.invalid.replyTo'],
  name: ['options.tooLong', { max: 200 }],
  signature: ['options.tooLong', { max: 20000 }],
  pageSize: ['options.pageSizeError']
}

export function fieldText($t, key) {
  const leaf = String(key || '').split('.').pop()
  const known = /^identities\.addresses\[\d+\]\.\w+$/.test(key) || key === 'display.pageSize'
  return known && Object.hasOwn(FIELD_TEXT, leaf) ? $t(...FIELD_TEXT[leaf]) : ''
}

export function mergeSection(current, value) {
  if (Array.isArray(value) || value === null || typeof value !== 'object') return value
  const base = current && typeof current === 'object' && !Array.isArray(current) ? copy(current) : {}
  return { ...base, ...value }
}

export default {
  data() {
    return { form: null, snapshot: '', errors: {}, busy: false }
  },
  computed: {
    ready() {
      return this.$prefs.loaded && this.form !== null
    },
    dirty() {
      return this.form !== null && JSON.stringify(this.form) !== this.snapshot
    }
  },
  watch: {
    '$prefs.loaded': {
      immediate: true,
      handler(loaded) {
        if (loaded && !this.dirty) this.load()
      }
    }
  },
  methods: {
    load() {
      this.form = copy(this.fromPrefs())
      this.snapshot = JSON.stringify(this.form)
      this.errors = {}
    },
    reset() {
      this.load()
    },
    async save() {
      if (!this.form || this.busy) return false
      this.errors = this.validate ? this.validate(this.form) || {} : {}
      if (Object.keys(this.errors).length) {
        this.$toast(this.$t('options.fixErrors'), { kind: 'error' })
        return false
      }
      this.busy = true
      let section = ''
      try {
        for (const [name, value] of Object.entries(this.toPrefs(this.form))) {
          section = name
          await this.$prefs.set(name, mergeSection(this.$prefs.get(name), value))
        }
        this.load()
        this.$toast(this.$t('options.saved'), { kind: 'success' })
        return true
      } catch (err) {
        const key = err && err.field ? errorKey(section, err.field) : ''
        const message = fieldText(this.$t, key) || this.$t.error(err)
        if (key) this.errors = { ...this.errors, [key]: message }
        this.$toast(this.$t('options.saveFailed', { message }), { kind: 'error' })
        return false
      } finally {
        this.busy = false
      }
    }
  }
}
