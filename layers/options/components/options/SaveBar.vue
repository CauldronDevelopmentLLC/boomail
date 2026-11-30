<template lang="pug">
//- Renders into the options page's action bar (top right). defer waits for
//- the host to mount the target first.
teleport(:to="'#' + target" :defer="true")
  .options-save-bar
    span.status(v-if="dirty && !busy" role="status") {{ $t('options.unsaved') }}
    bm-button(
      icon="save"
      :label="$t('options.save')"
      :busy="busy"
      :disabled="!dirty"
      @click="$emit('save')"
    )
    bm-button(
      icon="cancel"
      :label="$t('options.reset')"
      :title="$t('options.resetTip')"
      :disabled="!dirty || busy"
      @click="$emit('reset')"
    )
</template>

<script>
import { OPTIONS_ACTIONS } from '#shared/registries.js'

export default {
  name: 'OptionsSaveBar',
  props: {
    busy: { type: Boolean, default: false },
    dirty: { type: Boolean, default: false }
  },
  emits: ['save', 'reset'],
  data() {
    return { target: OPTIONS_ACTIONS }
  }
}
</script>

<style lang="stylus" scoped>
.options-save-bar
  display flex
  align-items center
  gap 8px

.status
  color var(--bm-muted)
  font-size 0.9em
  white-space nowrap
</style>
