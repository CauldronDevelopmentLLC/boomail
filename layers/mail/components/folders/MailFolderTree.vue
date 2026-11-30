<template lang="pug">
nav.folder-tree(:aria-label="$t('mail.folders.label')")
  ul
    li.folder(
      v-for="f in shown"
      :key="f.path"
      :class="{ current: f.path === current, special: !!f.role, group: f.noSelect }"
      :style="{ paddingLeft: (f.level * 14) + 'px' }"
      :data-path="f.path"
    )
      //- The chevron on the left, in a narrow column kept on every row so
      //- names line up.
      bm-disclosure.toggle(
        v-if="parents.has(f.path)"
        :expanded="!isCollapsed(f)"
        :title="$t(isCollapsed(f) ? 'mail.folders.expand' : 'mail.folders.collapse', { name: f.name })"
        @toggle="$emit('toggle', f.path)"
      )
      span.spacer(v-else)
      span.name(v-if="f.noSelect")
        bm-icon(:name="icon(f)")
        span.text {{ f.name }}
      router-link.name(
        v-else
        :to="link(f)"
        :aria-current="f.path === current ? 'page' : undefined"
        @click="$emit('pick', f.path)"
      )
        bm-icon(:name="icon(f)")
        span.text {{ f.name }}
      span.count(v-if="count(f)")
        bm-badge(
          :count="count(f).unseen"
          kind="accent"
          :label="$t('mail.folders.unseen', { n: count(f).unseen })"
        )
        span.total(v-if="count(f).total !== null") {{ count(f).total }}
</template>

<script>
import { href } from '#shared/routes.js'
import { visibleFolders, parentPaths, folderIcon, folderCount } from '../../lib/list/format.js'

// The folder pane. folders comes in tree order (core's folders.orderedSubscribed),
// groups that collapse, and unseen counts. Trash has no Purge action.
export default {
  name: 'MailFolderTree',
  props: {
    folders: { type: Array, required: true },
    current: { type: String, default: '' },
    collapsed: { type: Array, default: () => [] },
    unseenNotify: { type: String, default: 'all' },
    unseenType: { type: String, default: 'unseen' }
  },
  // pick(path): any click on a folder; the pane clears its quick filter, and
  // reloads it when it is the folder already open.
  emits: ['toggle', 'pick'],
  computed: {
    parents() {
      return parentPaths(this.folders)
    },
    shown() {
      return visibleFolders(this.folders, this.collapsed)
    }
  },
  methods: {
    isCollapsed(f) {
      return this.collapsed.includes(f.path)
    },
    icon(f) {
      return folderIcon(f, this.parents.has(f.path))
    },
    count(f) {
      return folderCount(f, { unseenNotify: this.unseenNotify, unseenType: this.unseenType })
    },
    link(f) {
      return href('mail', { folder: f.path })
    }
  }
}
</script>

<style lang="stylus" scoped>
.folder-tree
  color var(--bm-folder-text)
  background var(--bm-folder-pane)
  height 100%
  overflow auto
  padding 4px 2px

ul
  list-style none
  margin 0
  padding 0

.folder
  display flex
  align-items center
  gap 2px
  min-height 28px
  border-radius 3px
  &.current
    background var(--bm-accent)
    color var(--bm-on-accent)
    .name
      color inherit
  &.special .name
    color var(--bm-special-folder)
  &.current.special .name
    color inherit
  &.group .name
    color var(--bm-no-select-folder)

.toggle, .spacer
  flex none
  width 16px

.name
  display flex
  align-items center
  gap 6px
  flex 1
  min-width 0
  color inherit
  text-decoration none
  padding 3px 4px
  .text
    overflow hidden
    text-overflow ellipsis
    white-space nowrap

a.name:focus-visible
  outline 2px solid var(--bm-focus)
  outline-offset -2px
  border-radius 3px

.count
  display flex
  align-items center
  gap 4px
  padding-right 6px
  font-variant-numeric tabular-nums

.total
  color var(--bm-muted)
  font-size 0.85em
</style>
