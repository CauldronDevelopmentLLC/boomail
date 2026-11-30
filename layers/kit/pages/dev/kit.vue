<template lang="pug">
.kit-gallery
  h1 Widget kit
  p.kit-gallery__lead Every kit widget, with its main states. Switch themes to check the colors.

  section
    h2 BmButton
    .kit-gallery__row
      bm-button(icon="send" label="Send" @click="note('Send clicked')")
      bm-button(icon="reply" label="Reply")
      bm-button(icon="delete" label="Delete")
      bm-button(icon="refresh" label="Refresh")
      bm-button(icon="print" title="Print")
      bm-button(icon="save" label="Saving" busy)
      bm-button(icon="flag" label="Flag" :pressed="flagged" @click="flagged = !flagged")
      bm-button(icon="attach" label="Disabled" disabled)
    .kit-gallery__row
      bm-button(icon="compose" label="Small" size="sm")
      bm-button(icon="search" title="Search" size="sm")
      bm-button(icon="inbox" label="Link to the mail list" to="/")
    p.kit-gallery__note(v-if="last" aria-live="polite") {{ last }}

  section
    h2 BmMenuButton
    .kit-gallery__row
      bm-menu-button(icon="move" label="Move to" :items="folders" @select="note('Move to ' + $event)")
      bm-menu-button(icon="sort" label="Sort" :items="sortItems" @select="sortBy = $event")
      bm-menu-button(icon="menu" title="More" :items="[{ id: 'a', label: 'Only item' }]" @select="note('More: ' + $event)")

  section
    h2 BmIcon
    .kit-gallery__icons
      .kit-gallery__icon(v-for="name in iconNames" :key="name")
        bm-icon(:name="name" :size="20")
        code {{ name }}

  section
    h2 Form fields
    .kit-gallery__grid
      bm-input(v-model="form.name" label="Name" hint="Shown in the From line." placeholder="Jo Example")
      bm-input(v-model="form.email" label="Email" type="email" icon="user" autocomplete="email" error="Enter a full address.")
      bm-input(v-model="form.search" label="Search" type="search" icon="search" hide-label placeholder="Search mail")
      bm-input(model-value="read only" label="Read only" readonly)
      bm-select(v-model="form.size" label="Page size" :options="sizeOptions")
      bm-select(v-model="form.theme" label="Theme" icon="theme" :options="themeOptions" hint="Applies at once.")
      bm-select(v-model="form.size" label="Page size, small text" small-text :options="sizeOptions")
      bm-combobox(v-model="form.from" label="From" :entries="fromEntries" hint="Wildcard entries take any name before the @.")
      p.kit-gallery__note From: {{ form.from || '(empty)' }}
    bm-textarea(v-model="form.body" label="Message" :rows="4" autosize)
    bm-textarea(v-model="form.sig" label="Signature" monospace :rows="3")
    .kit-gallery__row
      bm-checkbox(v-model="form.html" label="Show HTML mail" hint="Plain text when off.")
      bm-checkbox(v-model="form.all" label="Select all" :indeterminate="!form.all")
      bm-checkbox(:model-value="true" label="Disabled" disabled)

  section
    h2 Compact fields, label beside
    p.kit-gallery__note size="sm" and label-position="side". The parent sets --bm-label-width so the labels line up.
    .kit-gallery__side-form
      bm-combobox(v-model="form.from" label="From" :entries="fromEntries" size="sm" label-position="side")
      bm-input(v-model="form.to" label="To" type="email" multiple autocomplete="email" size="sm" label-position="side")
      bm-input(v-model="form.subject" label="Subject" size="sm" label-position="side" hint="Shown in the message list.")
      bm-select(v-model="form.priority" label="Priority" :options="priorityOptions" size="sm" label-position="side")
      bm-textarea(v-model="form.note" label="Note" :rows="2" size="sm" label-position="side")
    p.kit-gallery__note Toolbar rows: every control in a row has the same height.
    .kit-gallery__toolbar(v-for="s in ['md', 'sm']" :key="s" role="toolbar" :aria-label="'Controls, size ' + s" :data-size="s")
      bm-button(icon="reply" label="Reply" :size="s")
      bm-button(icon="delete" title="Delete" :size="s")
      bm-button(icon="send" label="Send" :size="s")
      bm-button(icon="delete" label="Delete" :size="s")
      bm-button(icon="refresh" title="Refresh" :size="s")
      bm-menu-button(icon="move" label="Move to" :items="folders" :size="s")
      bm-menu-button(icon="sort" title="Sort" :items="sortItems" :size="s")
      bm-select(v-model="form.size" label="Page size" hide-label :options="sizeOptions" :size="s")
      bm-input(v-model="form.search" label="Search" hide-label type="search" icon="search" placeholder="Search" :size="s")
      bm-combobox(v-model="form.from" label="From" hide-label :entries="fromEntries" :size="s")
      bm-checkbox(v-if="s === 'md'" v-model="form.html" label="HTML")
    .kit-gallery__row
      bm-input(v-model="form.subject" label="Default size" label-position="side")
      bm-input(v-model="form.subject" label="Small" size="sm")

  section
    h2 BmFileDrop, BmFileChip, BmProgress
    bm-file-drop(label="Attach files" @files="addFiles")
      bm-file-chip(
        v-for="f in files"
        :key="f.id"
        :name="f.name"
        :size="f.size"
        :progress="f.progress"
        :error="f.error"
        @remove="files = files.filter(x => x.id !== f.id)"
      )
    .kit-gallery__row
      bm-file-chip(name="report.pdf" :size="482113" href="#" :removable="false")
      bm-file-chip(name="huge-video.mov" :size="81234567" error="Too large. The limit is 40 MB.")
    .kit-gallery__stack
      bm-progress(:value="42" label="Upload 42%")
      bm-progress(label="Working")
      bm-progress(:value="86" tone="warning" label="86% of context")

  section
    h2 Feedback
    .kit-gallery__row
      bm-spinner(size="sm")
      bm-spinner
      bm-spinner(size="lg")
      span.kit-gallery__pair
        span Inbox
        bm-badge(:count="3" label="3 unseen")
      span.kit-gallery__pair
        span Lists
        bm-badge(:count="120000" kind="accent" label="120000 unseen")
      span.kit-gallery__pair
        span Zero
        bm-badge(:count="0" show-zero)
      span.kit-gallery__pair
        bm-disclosure(:expanded="treeOpen" :title="treeOpen ? 'Collapse Lists' : 'Expand Lists'" @toggle="treeOpen = $event")
        span Lists
      span.kit-gallery__pair
        bm-chip(label="This folder")
        bm-chip(v-if="chipShown" label="3 selected" removable @remove="chipShown = false")
      span.kit-gallery__pair
        bm-sort-header(label="Subject" :direction="sortDir" title="Sort by Subject" @sort="sortDir = sortDir === 'asc' ? 'desc' : 'asc'")
        bm-sort-header(label="Size" title="Sort by Size")
      bm-tooltip(text="Reload the folder list")
        bm-button(icon="refresh" label="Hover me")
      bm-tooltip(text="Below" placement="bottom")
        bm-button(icon="info" title="Bottom tooltip")
    .kit-gallery__stack
      bm-toast(message="Moved 3 messages to Lists.IEEE." kind="success" :timeout="0")
      bm-toast(message="Deleted 1 message." :timeout="0" action-label="Undo" action-icon="previous")
      bm-toast(message="The server refused joe@example.com." kind="error" :timeout="0")

  section
    h2 BmDialog
    bm-button(icon="delete" label="Delete folder" @click="dialog = true")
    bm-dialog(:open="dialog" title="Delete Lists.IEEE?" icon="warning" size="sm" @close="dialog = false")
      p This deletes the folder and its 4120 messages.
      bm-input(v-model="confirmText" label="Type DELETE to confirm")
      template(#actions)
        bm-button(icon="cancel" label="Cancel" @click="dialog = false")
        bm-button(icon="delete" label="Delete" :disabled="confirmText !== 'DELETE'" @click="dialog = false")

  section
    h2 BmTabs
    bm-tabs(v-model="tab" label="Options" :tabs="tabs")
      p Panel: {{ tab }}
    bm-tabs(v-model="tab" label="Options, vertical" :tabs="tabs" orientation="vertical")
      p Panel: {{ tab }}

  section
    h2 BmTable
    p.kit-gallery__note A real table with lines, then a grid list with zebra rows only.
    bm-table
      table
        thead
          tr
            th(scope="col") Folder
            th.kit-gallery__num(scope="col") Messages
            th.kit-gallery__num(scope="col") Unseen
        tbody
          tr(v-for="f in folders" :key="f.id")
            th(scope="row") {{ f.label }}
            td.kit-gallery__num {{ f.label.length * 3 }}
            td.kit-gallery__num {{ f.level ? 0 : 2 }}
    bm-table.kit-gallery__rules(:lines="false")
      .kit-gallery__rule.bm-table__head
        span.bm-table__cell If
        span.bm-table__cell contains
      .kit-gallery__rule.bm-table__row(v-for="w in ['news', 'report', 'list']" :key="w")
        span.bm-table__cell From
        span.bm-table__cell {{ w }}@example.org

  section
    h2 BmSplitPane and BmVirtualList
    p.kit-gallery__note Sizes: {{ paneSizes.join(', ') }}. Selected: {{ selected.length }}. Open: {{ openKey ?? 'none' }}.
    .kit-gallery__panes
      bm-split-pane(v-model:sizes="paneSizes" label="Resize panes")
        template(#pane1)
          ul.kit-gallery__folders
            li(v-for="f in folders" :key="f.id" :style="{ paddingLeft: (f.level || 0) + 'rem' }") {{ f.label }}
        template(#pane2)
          bm-virtual-list(
            v-model:selected="selected"
            :items="messages"
            :item-height="28"
            :active="openKey"
            label="Messages"
            @open="openKey = $event"
            @reach-end="more"
          )
            template(#default="{ item }")
              .kit-gallery__msg
                strong(v-if="!item.seen") {{ item.from }}
                span(v-else) {{ item.from }}
                span.kit-gallery__subject {{ item.subject }}
            template(#empty)
              bm-empty-state(icon="empty" title="No messages")
        template(#pane3)
          .kit-gallery__reader
            p(v-if="openKey !== null") Message {{ openKey }}
            bm-empty-state(v-else icon="inbox" title="No message open" text="Pick a message from the list.")

  section
    h2 BmMarkdown
    p.kit-gallery__note Chat answers as safe text. Citations use the citation slot; raw HTML, images and links stay plain text.
    .kit-gallery__markdown
      bm-markdown(:source="markdown")
        template(#citation="{ ref }")
          span.kit-gallery__cite(:title="ref") {{ ref.split('/').pop() }}
      bm-markdown(source="Without the slot a citation stays text: [[INBOX/1700000000/88231]]")

  section
    h2 BmEmptyState
    bm-empty-state(icon="empty" title="This folder is empty" text="New mail shows up here.")
      template(#actions)
        bm-button(icon="refresh" label="Check mail")
</template>

<script>
import { ICON_NAMES } from '../../icons.js'
import { KIT_COMPONENTS } from '../../lib/widgets.js'

const message = i => ({ id: i, from: `Sender ${i}`, subject: `Subject line number ${i}`, seen: i % 3 !== 0 })

export default {
  name: 'KitGallery',
  components: KIT_COMPONENTS,
  data() {
    return {
      last: '',
      treeOpen: true,
      chipShown: true,
      sortDir: 'asc',
      flagged: false,
      sortBy: 'date',
      folders: [
        { id: 'INBOX', label: 'INBOX', icon: 'inbox' },
        { id: 'Drafts', label: 'Drafts', icon: 'drafts' },
        { id: 'Lists', label: 'Lists', icon: 'folderGroup', disabled: true },
        { id: 'Lists.IEEE', label: 'IEEE', icon: 'folder', level: 1 },
        { id: 'Lists.Linux', label: 'Linux', icon: 'folder', level: 1 },
        { id: 'Trash', label: 'Trash', icon: 'trash' }
      ],
      form: {
        name: '', email: 'joe@', search: '', size: 50, theme: 'light', from: 'joe@example.com',
        to: 'sam@example.org', subject: 'Lunch on Friday', priority: 'normal', note: '',
        body: 'Hello,\n\nThe textarea grows as you type.', sig: '-- \nJoe', html: true, all: false
      },
      priorityOptions: [{ value: 'high', label: 'High' }, { value: 'normal', label: 'Normal' }, { value: 'low', label: 'Low' }],
      sizeOptions: [25, 50, 100, 200].map(n => ({ value: n, label: `${n} messages` })),
      themeOptions: [
        { value: 'system', label: 'System' }, { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' }, { value: 'old', label: 'SquirrelMail', disabled: true }
      ],
      fromEntries: [
        { value: 'joe@example.com', label: 'Jo Example' },
        { value: '*@jo.example.com', label: 'Any name at jo.example.com', hint: 'Type the name before the @.' },
        { value: 'jo@example.org', label: 'Work' }
      ],
      files: [
        { id: 1, name: 'photo.jpg', size: 2400000, progress: 64, error: '' },
        { id: 2, name: 'notes.txt', size: 812, progress: null, error: '' }
      ],
      dialog: false,
      confirmText: '',
      tab: 'display',
      tabs: [
        { id: 'identities', label: 'Identities', icon: 'identities' },
        { id: 'display', label: 'Display', icon: 'display' },
        { id: 'columns', label: 'Columns', icon: 'columns' },
        { id: 'password', label: 'Password', icon: 'password' }
      ],
      paneSizes: [180, 360],
      messages: Array.from({ length: 200 }, (_, i) => message(i + 1)),
      selected: [],
      openKey: null,
      markdown: [
        '## Summary',
        'Sam asks to **move lunch** to *Friday* [[INBOX/1700000000/88231]].',
        '',
        '1. Reply to Sam',
        '2. Check the `Lists.IEEE` folder',
        '   - two new **IEEE** notes [[Lists.IEEE/1700000000/12]]',
        '',
        '```',
        'require ["fileinto"];',
        'if address :is "from" "news@example.org" { fileinto "Lists"; }',
        '```',
        'Raw <b>HTML</b> stays text, a [link](https://example.org) shows its URL, and ![an image](https://example.org/a.png) never loads.'
      ].join('\n')
    }
  },
  computed: {
    iconNames() { return ICON_NAMES },
    sortItems() {
      return ['date', 'from', 'subject', 'size'].map(id => ({ id, label: id[0].toUpperCase() + id.slice(1), checked: id === this.sortBy }))
    }
  },
  methods: {
    note(text) { this.last = text },
    addFiles(list) {
      for (const f of list) {
        const entry = { id: Date.now() + Math.random(), name: f.name, size: f.size, progress: 0, error: '' }
        this.files.push(entry)
        const tick = () => {
          const e = this.files.find(x => x.id === entry.id)
          if (!e) return
          e.progress = Math.min(100, e.progress + 20)
          if (e.progress < 100) setTimeout(tick, 300)
          else e.progress = null
        }
        setTimeout(tick, 300)
      }
    },
    more() {
      if (this.messages.length >= 1000) return
      const n = this.messages.length
      this.messages = this.messages.concat(Array.from({ length: 200 }, (_, i) => message(n + i + 1)))
    }
  }
}
</script>

<style lang="stylus" scoped>
.kit-gallery
  max-width 64rem
  margin 0 auto
  padding 1rem 1.5rem 4rem
  background var(--bm-background)
  color var(--bm-text)
  section
    margin-top 2rem
  h2
    font-size 1.1rem
    border-bottom 1px solid var(--bm-border)
    padding-bottom 0.3rem
.kit-gallery__lead, .kit-gallery__note
  color var(--bm-muted)
.kit-gallery__row
  display flex
  flex-wrap wrap
  align-items center
  gap 0.75rem
  margin 0.5rem 0
.kit-gallery__grid
  display grid
  grid-template-columns repeat(auto-fill, minmax(16rem, 1fr))
  gap 1rem
  margin-bottom 1rem
.kit-gallery__toolbar
  display flex
  flex-wrap wrap
  align-items center
  gap 0.4rem
  margin-bottom 0.6rem
  > .bm-input, > .bm-select, > .bm-combobox
    width 11rem
.kit-gallery__side-form
  --bm-label-width 6rem
  display flex
  flex-direction column
  gap 0.4rem
  max-width 32rem
  margin-bottom 1rem
.kit-gallery__stack
  display flex
  flex-direction column
  gap 0.6rem
  margin-top 0.75rem
.kit-gallery__pair
  display inline-flex
  align-items center
  gap 0.4rem
.kit-gallery__icons
  display grid
  grid-template-columns repeat(auto-fill, minmax(9rem, 1fr))
  gap 0.4rem
.kit-gallery__icon
  display flex
  align-items center
  gap 0.5rem
  code
    color var(--bm-muted)
    font-size 0.85em
.kit-gallery__num
  text-align right

.kit-gallery__rules
  margin-top 1rem
  max-width 24rem

.kit-gallery__rule
  display grid
  grid-template-columns 6rem 1fr

.kit-gallery__panes
  height 22rem
  border 1px solid var(--bm-border)
.kit-gallery__folders
  margin 0
  padding 0.5rem
  list-style none
  background var(--bm-folder-pane)
  color var(--bm-folder-text)
  min-height 100%
  box-sizing border-box
.kit-gallery__msg
  display flex
  gap 0.75rem
  align-items center
  height 100%
  padding 0 0.6rem
  white-space nowrap
.kit-gallery__subject
  overflow hidden
  text-overflow ellipsis
.kit-gallery__reader
  padding 0.5rem 1rem
.kit-gallery__markdown
  display flex
  flex-direction column
  gap 1rem
  max-width 36rem
  padding 0.75rem 1rem
  border 1px solid var(--bm-border)
  background var(--bm-surface)
.kit-gallery__cite
  display inline-block
  padding 0 0.4em
  border 1px solid var(--bm-border)
  border-radius 0.6em
  color var(--bm-link)
  font-size 0.85em
</style>
