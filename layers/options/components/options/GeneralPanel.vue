<template lang="pug">
section.options-general
  template(v-if="ready")
    .fields
      //- Saved at once, like the theme: the whole UI switches on change.
      bm-select.language(
        :model-value="language"
        :label="$t('options.language')"
        :options="languages"
        :disabled="!!savingLanguage"
        @update:model-value="setLanguage"
      )
      bm-select.timezone(
        v-model="form.timezone"
        :label="$t('options.timezone')"
        :options="timezones"
      )
      bm-select.date-format(
        v-model="form.dateFormat"
        :label="$t('options.dateFormat')"
        :options="dateFormats"
      )
      bm-select.hour-format(
        :model-value="form.hour24 ? '24' : '12'"
        :label="$t('options.hourFormat')"
        :options="hourFormats"
        @update:model-value="form.hour24 = $event === '24'"
      )
    //- Sections other layers add here (notify: browser notifications). They
    //- save their own settings, not through the Save button.
    component(v-for="sec in $registry.sectionsFor('general')" :key="sec.id" :is="sec.component")
    options-save-bar(:busy="busy" :dirty="dirty" @save="save" @reset="reset")
  bm-spinner(v-else :label="$t('options.loading')")
</template>

<script>
import prefsPanel from '../../mixins/prefsPanel.js'
import { timeZones, zoneOptions, loadZoneCities, dateExample } from '../../format.js'
import OptionsSaveBar from './SaveBar.vue'
import { LANGUAGES, LANGUAGE_NAMES } from '#shared/prefs/display.js'

const KEYS = ['timezone', 'dateFormat', 'hour24']

// Options → General, the first panel: language (saved at once), time zone,
// date and hour format (Save button), then the sections other layers add
// (notify: browser notifications).
export default {
  name: 'OptionsGeneralPanel',
  components: { OptionsSaveBar },
  mixins: [prefsPanel],
  data() {
    return { savingLanguage: '', cities: {} }
  },
  computed: {
    language() {
      return this.savingLanguage || this.$prefs.get('display').language || 'en'
    },
    // Each language in its own name, whatever the UI language.
    languages() {
      return LANGUAGES.map(value => ({ value, label: LANGUAGE_NAMES[value] }))
    },
    timezones() {
      return zoneOptions(timeZones(this.form?.timezone), { tag: this.$t.tag, cities: this.cities })
    },
    dateFormats() {
      const key = { locale: 'dateLocale', mdy: 'dateMdy', dmy: 'dateDmy', ymd: 'dateYmd' }
      return Object.entries(key).map(([value, k]) => ({ value, label: this.$t(`options.${k}`, { example: dateExample(value, undefined, this.$t.tag) }) }))
    },
    hourFormats() {
      return [{ value: '12', label: this.$t('options.hour12') }, { value: '24', label: this.$t('options.hour24') }]
    }
  },
  watch: {
    // Time zone cities in the UI language (Tiflis, 洛杉矶).
    '$t.locale': {
      immediate: true,
      async handler(lang) {
        try {
          const cities = await loadZoneCities(lang)
          if (this.$t.locale === lang) this.cities = cities
        } catch {
          this.cities = {}
        }
      }
    }
  },
  methods: {
    async setLanguage(lang) {
      if (lang === this.language || this.savingLanguage) return
      this.savingLanguage = lang
      try {
        await this.$prefs.set('display', { ...this.$prefs.get('display'), language: lang })
        // Core follows display.language after the save; this also covers
        // hosts without core (tests).
        if (this.$t.setLocale) this.$t.setLocale(lang)
      } catch (err) {
        this.$toast(this.$t('options.saveFailed', { message: this.$t.error(err) }), { kind: 'error' })
      } finally {
        this.savingLanguage = ''
      }
    },
    fromPrefs() {
      const d = this.$prefs.get('display')
      return Object.fromEntries(KEYS.map(k => [k, d[k]]))
    },
    toPrefs(form) {
      return { display: { ...form } }
    }
  }
}
</script>

<style lang="stylus" scoped>
.options-general
  max-width 720px

.fields
  display grid
  grid-template-columns 1fr 1fr
  gap 12px

  @media (max-width 600px)
    grid-template-columns 1fr
</style>
