<template lang="pug">
.bm-file-drop(
  :class="{ 'bm-file-drop--over': over, 'bm-file-drop--disabled': disabled }"
  :aria-disabled="disabled ? 'true' : null"
  @dragenter.prevent="onDragEnter"
  @dragover.prevent="onDragOver"
  @dragleave="onDragLeave"
  @drop.prevent="onDrop"
)
  .bm-file-drop__bar
    bm-button(icon="attach" :label="label" :disabled="disabled" @click="pick")
    span.bm-file-drop__hint(aria-hidden="true") {{ hintText }}
  input.bm-file-drop__input(
    ref="input"
    type="file"
    tabindex="-1"
    aria-hidden="true"
    :multiple="multiple"
    :accept="accept || null"
    :disabled="disabled"
    @change="onPick"
  )
  .bm-file-drop__content(v-if="$slots.default")
    slot
</template>

<script>
import { acceptMatches, namePasted } from '../lib/files.js'
import { kitText } from '../lib/text.js'
import BmButton from './BmButton.vue'

// Drop zone and file picker. Emits files once per pick, drop or paste.
// With paste on, images pasted anywhere on the page arrive as files, unless
// the paste also carries text and lands in a text field.
export default {
  name: 'BmFileDrop',
  components: { BmButton },
  props: {
    label: { type: String, required: true },
    multiple: { type: Boolean, default: true },
    accept: { type: String, default: '' },
    paste: { type: Boolean, default: true },
    disabled: { type: Boolean, default: false }
  },
  emits: ['files'],
  data() {
    return { over: false, depth: 0 }
  },
  computed: {
    hintText() {
      return kitText(this, this.multiple ? 'dropFiles' : 'dropFile')
    }
  },
  mounted() {
    document.addEventListener('paste', this.onPaste)
  },
  beforeUnmount() {
    document.removeEventListener('paste', this.onPaste)
  },
  methods: {
    pick() {
      if (!this.disabled) this.$refs.input.click()
    },
    onPick(e) {
      this.send([...(e.target.files || [])])
      e.target.value = ''
    },
    onDragEnter(e) {
      if (this.disabled || !hasFiles(e)) return
      this.depth++
      this.over = true
    },
    onDragOver(e) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = this.disabled ? 'none' : 'copy'
    },
    onDragLeave() {
      this.depth = Math.max(0, this.depth - 1)
      if (!this.depth) this.over = false
    },
    onDrop(e) {
      this.depth = 0
      this.over = false
      if (this.disabled) return
      this.send([...(e.dataTransfer?.files || [])])
    },
    onPaste(e) {
      if (!this.paste || this.disabled || !e.clipboardData) return
      const files = clipboardFiles(e.clipboardData)
      if (!files.length) return
      const text = e.clipboardData.getData && e.clipboardData.getData('text/plain')
      const t = e.target
      const inField = t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable)
      if (text && inField) return
      e.preventDefault()
      this.send(files.map(namePasted))
    },
    send(files) {
      let list = files.filter(f => acceptMatches(f, this.accept))
      if (!this.multiple) list = list.slice(0, 1)
      if (list.length) this.$emit('files', list)
    }
  }
}

function hasFiles(e) {
  const types = e.dataTransfer?.types
  return !types || [...types].includes('Files')
}

function clipboardFiles(data) {
  const files = [...(data.files || [])]
  if (files.length) return files
  return [...(data.items || [])].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean)
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-file-drop
  box-sizing border-box
  padding 0.5rem
  border 1px dashed var(--bm-border)
  border-radius 3px
  background transparent
  color var(--bm-text)
.bm-file-drop--over
  border-color var(--bm-focus)
  border-style solid
  background selected-bg()
.bm-file-drop--disabled
  opacity 0.6
.bm-file-drop__bar
  display flex
  flex-wrap wrap
  align-items center
  gap 0.6rem
.bm-file-drop__hint
  color var(--bm-muted)
  font-size 0.9em
.bm-file-drop__input
  display none
.bm-file-drop__content
  display flex
  flex-wrap wrap
  gap 0.4rem
  margin-top 0.5rem
</style>
