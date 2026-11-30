<template lang="pug">
.reader-receipt(role="status")
  span {{ $t('mail.reader.receiptAsked', { name: to.name || to.address }) }}
  .actions
    bm-button(icon="sendReceipt" :label="$t('mail.reader.sendReceipt')" :title="$t('mail.reader.tip.sendReceipt')" :busy="busy" data-action="send-receipt" @click="$emit('send')")
    bm-button(icon="ignore" :label="$t('mail.reader.ignore')" :title="$t('mail.reader.tip.ignore')" :disabled="busy" data-action="ignore-receipt" @click="$emit('ignore')")
</template>

<script>
// The read receipt prompt. boomail never sends a receipt on its own.
export default {
  name: 'ReaderReceipt',
  props: {
    to: { type: Object, required: true },
    busy: { type: Boolean, default: false }
  },
  emits: ['send', 'ignore']
}
</script>

<style lang="stylus" scoped>
.reader-receipt
  display flex
  flex-wrap wrap
  align-items center
  justify-content space-between
  gap 6px 12px
  margin 6px 14px
  padding 7px 10px
  border 1px solid var(--bm-border)
  border-radius 3px
  color var(--bm-text)

.actions
  display flex
  gap 6px
</style>
