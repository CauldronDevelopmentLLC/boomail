<template lang="pug">
component.bm-markdown-list(:is="list.ordered ? 'ol' : 'ul'" :start="list.ordered && list.start !== 1 ? list.start : null")
  li.bm-markdown-list__item(v-for="(item, i) in list.items" :key="i")
    kit-markdown-inline(:segments="item.inline")
      template(v-if="$slots.citation" #citation="p")
        slot(name="citation" v-bind="p")
    kit-markdown-list(v-for="(sub, j) in item.children" :key="j" :list="sub")
      template(v-if="$slots.citation" #citation="p")
        slot(name="citation" v-bind="p")
</template>

<script>
// One Markdown list from lib/markdown.js, with its nested lists (at most
// MAX_LIST_DEPTH deep). Internal to BmMarkdown: not auto-registered.
import KitMarkdownInline from './KitMarkdownInline.vue'

export default {
  name: 'KitMarkdownList',
  components: { KitMarkdownInline },
  props: {
    list: { type: Object, required: true }
  }
}
</script>

<style lang="stylus" scoped>
.bm-markdown-list
  margin 0.4em 0
  padding-left 1.5em
.bm-markdown-list .bm-markdown-list
  margin 0.15em 0
.bm-markdown-list__item
  white-space pre-line
  overflow-wrap anywhere
  & + &
    margin-top 0.15em
</style>
