<template lang="pug">
template(v-for="(s, i) in segments" :key="i")
  slot(v-if="s.kind === 'ref'" name="citation" v-bind="{ ref: s.ref }") {{ '[[' + s.ref + ']]' }}
  code.bm-markdown-inline__code(v-else-if="s.kind === 'code'") {{ s.text }}
  strong(v-else-if="s.bold && s.italic")
    em {{ s.text }}
  strong(v-else-if="s.bold") {{ s.text }}
  em(v-else-if="s.italic") {{ s.text }}
  template(v-else) {{ s.text }}
</template>

<script>
// Inline Markdown segments from lib/markdown.js as text nodes. Internal to
// BmMarkdown: not auto-registered (lib/, not components/).
export default {
  name: 'KitMarkdownInline',
  props: {
    segments: { type: Array, required: true }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-markdown-inline__code
  font-family $font-mono
  font-size 0.9em
  padding 0.05em 0.3em
  border-radius 3px
  background tint('text', 8%)
  overflow-wrap anywhere
</style>
