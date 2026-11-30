// this.$t. Layers add their messages with nuxtApp.$t.add(layer, messages, lang)
// in a plugin that depends on core:i18n. The language starts as the one
// last used in this browser (or the browser's own); core:language switches
// it to the user's display.language after login.
import { createT, localeState, guessLanguage, applyLanguage } from '../lib/i18n.js'
import en from '../messages/en.js'
import de from '../messages/de.js'
import it from '../messages/it.js'
import ka from '../messages/ka.js'
import fi from '../messages/fi.js'
import zh from '../messages/zh.js'
// The kit has no plugins; core adds its widgets' own text.
import kitEn from '#layers/kit/messages.js'
import kitDe from '#layers/kit/messages.de.js'
import kitIt from '#layers/kit/messages.it.js'
import kitKa from '#layers/kit/messages.ka.js'
import kitFi from '#layers/kit/messages.fi.js'
import kitZh from '#layers/kit/messages.zh.js'

export default defineNuxtPlugin({
  name: 'core:i18n',
  setup() {
    const t = createT({}, { state: localeState })
    t.add('core', en)
    t.add('core', de, 'de')
    t.add('core', it, 'it')
    t.add('core', ka, 'ka')
    t.add('core', fi, 'fi')
    t.add('core', zh, 'zh')
    t.add('kit', kitEn)
    t.add('kit', kitDe, 'de')
    t.add('kit', kitIt, 'it')
    t.add('kit', kitKa, 'ka')
    t.add('kit', kitFi, 'fi')
    t.add('kit', kitZh, 'zh')
    if (typeof window !== 'undefined') {
      t.locale = guessLanguage()
      applyLanguage(t.locale)
    }
    return { provide: { t } }
  }
})
