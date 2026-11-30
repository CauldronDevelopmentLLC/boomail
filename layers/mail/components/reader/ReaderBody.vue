<template lang="pug">
mixin content
  .content(:key="mode")
    template(v-if="mode === 'html'")
      iframe.html(
        ref="frame"
        :srcdoc="cleaned.doc"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerpolicy="no-referrer"
        :title="$t('mail.reader.bodyTitle')"
        :style="{ height: height + 'px' }"
        @load="onLoad"
      )
    .text(v-else role="document")
      .line(v-for="(l, i) in lines" :key="i" :class="quoteClass(l.level)")
        template(v-for="(s, j) in l.segments" :key="j")
          a(v-if="s.href" :href="s.href" target="_blank" rel="noopener noreferrer") {{ s.text }}
          span(v-else) {{ s.text }}

.reader-body
  .notice(v-if="notice" role="note")
    bm-icon(name="warning" :size="14")
    span {{ notice }}
  bm-tabs(
    v-if="both"
    :model-value="mode"
    :tabs="tabs"
    :label="$t('mail.reader.format')"
    @update:model-value="$emit('update:mode', $event)"
  )
    +content
  template(v-else)
    +content
</template>

<script>
import { textLines, mailto } from '../../lib/reader/format.js'

// The message body: cleaned HTML in a sandboxed iframe (never allow-scripts;
// allow-same-origin only so the reader can size the frame and catch mailto:
// links), or plain text with quote colors and links.
export default {
  name: 'ReaderBody',
  props: {
    html: { type: Boolean, default: false }, // the message has an HTML part
    text: { type: String, default: null },
    mode: { type: String, default: 'text' },
    cleaned: { type: Object, default: () => ({ doc: '', remoteImages: 0 }) },
    charsetNotice: { type: String, default: null }
  },
  emits: ['update:mode', 'compose', 'ready', 'key'],
  data() {
    return { height: 200 }
  },
  computed: {
    both() {
      return this.html && this.text !== null
    },
    tabs() {
      // Tabs are kit buttons: icon and label; on phones the icon only.
      return [
        { id: 'html', label: this.$t('mail.reader.html') },
        { id: 'text', label: this.$t('mail.reader.text') }
      ]
    },
    lines() {
      return textLines(this.text ?? '')
    },
    // The server's notice is English; it names the charset in quotes
    // (server/api/message/-message.js), so show our own text for it.
    notice() {
      const n = this.charsetNotice
      if (!n) return null
      const m = /charset "([^"]*)"/.exec(n)
      return m ? this.$t('mail.reader.charsetUnknown', { charset: m[1] }) : n
    }
  },
  mounted() {
    if (this.mode !== 'html') this.$emit('ready')
  },
  beforeUnmount() {
    this.observer?.disconnect()
  },
  methods: {
    quoteClass(level) {
      return level ? `quote${Math.min(level, 2)}` : ''
    },
    onLoad() {
      const frame = this.$refs.frame
      let doc
      try {
        doc = frame?.contentDocument
      } catch {
        doc = null
      }
      if (!doc || !doc.documentElement) return this.$emit('ready')
      const root = doc.documentElement
      const content = doc.querySelector('.bm-msg') || doc.body
      // The content's height (it can shrink), plus a horizontal scrollbar when
      // a wide table needs one; then never less than the root's scrollHeight,
      // so nothing is cut off.
      const fit = () => {
        const bar = Math.max(0, (frame.contentWindow?.innerHeight || 0) - root.clientHeight)
        const cs = content && frame.contentWindow?.getComputedStyle?.(content)
        const margins = cs ? (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0) : 0
        let h = Math.ceil((content?.getBoundingClientRect().height || 0) + margins + bar)
        if (h <= 0) h = root.scrollHeight
        this.height = Math.max(60, h)
        this.$nextTick(() => {
          if (root.scrollHeight > root.clientHeight + 1) this.height = Math.max(this.height, root.scrollHeight + bar)
        })
      }
      fit()
      // Measured: the frame grows with the content, so it needs no vertical
      // scrollbar of its own.
      root.style.overflowY = 'hidden'
      for (const img of doc.images || []) img.addEventListener('load', fit)
      this.observer?.disconnect()
      if (typeof ResizeObserver !== 'undefined' && content) {
        this.observer = new ResizeObserver(fit)
        this.observer.observe(content)
      }
      // Keys pressed inside the message reach the message view's shortcuts.
      doc.addEventListener('keydown', e => this.$emit('key', e))
      doc.addEventListener('click', e => {
        const a = e.target?.closest?.('a[href^="mailto:" i]')
        const mail = a && mailto(a.getAttribute('href'))
        if (mail) {
          e.preventDefault()
          this.$emit('compose', mail)
        }
      })
      this.$emit('ready')
    }
  }
}
</script>

<style lang="stylus" scoped>
.reader-body
  padding 6px 14px 10px
  background var(--bm-background)
  color var(--bm-text)

.notice
  display flex
  flex-wrap wrap
  align-items center
  gap 6px 10px
  margin 0 0 8px
  padding 6px 10px
  border 1px solid var(--bm-border)
  border-radius 3px
  font-size 0.92em

.html
  display block
  width 100%
  border 0
  background var(--bm-background)

.text
  font-family ui-monospace, SFMono-Regular, Menlo, Consolas, monospace
  font-size 0.92em
  white-space pre-wrap
  overflow-wrap anywhere

.line
  min-height 1.3em

.quote1
  color var(--bm-quote1)

.quote2
  color var(--bm-quote2)

a
  color var(--bm-link)
</style>
