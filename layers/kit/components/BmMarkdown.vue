<template lang="pug">
.bm-markdown
  template(v-for="(b, i) in blocks" :key="i")
    pre.bm-markdown__pre(v-if="b.type === 'code'" tabindex="0")
      code {{ b.text }}
    kit-markdown-list(v-else-if="b.type === 'list'" :list="b")
      template(v-if="$slots.citation" #citation="p")
        slot(name="citation" v-bind="p")
    p.bm-markdown__p(v-else :class="{ 'bm-markdown__heading': b.heading }")
      kit-markdown-inline(:segments="b.inline")
        template(v-if="$slots.citation" #citation="p")
          slot(name="citation" v-bind="p")
</template>

<script>
// Chat Markdown as safe text. lib/markdown.js parses; this renders only
// elements we pick and text nodes, never v-html. See shared/kit-api.js.
import { parseMarkdown } from '../lib/markdown.js'
import KitMarkdownInline from '../lib/KitMarkdownInline.vue'
import KitMarkdownList from '../lib/KitMarkdownList.vue'

export default {
  name: 'BmMarkdown',
  components: { KitMarkdownInline, KitMarkdownList },
  props: {
    source: { type: String, required: true }
  },
  computed: {
    blocks() { return parseMarkdown(this.source) }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-markdown
  color var(--bm-text)
  line-height 1.45
  overflow-wrap anywhere
.bm-markdown__p
  margin 0.4em 0
  white-space pre-line
.bm-markdown__p:first-child, .bm-markdown__pre:first-child
  margin-top 0
.bm-markdown__p:last-child, .bm-markdown__pre:last-child
  margin-bottom 0
.bm-markdown__heading
  margin-top 0.7em
.bm-markdown__pre
  margin 0.5em 0
  padding 0.5em 0.7em
  overflow-x auto
  border 1px solid var(--bm-border)
  border-radius 4px
  background tint('text', 6%, 'var(--bm-surface)')
  font-family $font-mono
  font-size 0.88em
  line-height 1.4
  white-space pre
  overflow-wrap normal
  &:focus-visible
    focus-ring()
</style>
