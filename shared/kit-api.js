// The widget kit contract. Track K builds exactly these components in
// layers/kit/. Feature layers code against this list before the kit exists.
//
// Every component is auto-imported by Nuxt under its name (BmButton or
// bm-button in Pug). v-model uses modelValue and update:modelValue.
// Prop types are Vue prop types. A prop with required: true has no default.
// "values" lists the allowed values of a String prop.
// Icons: every icon prop takes a name from ACTION_ICONS (an action, such as
// "reply") or OBJECT_ICONS (a thing, such as "inbox"). Never a lucide name.

// Action name -> lucide icon. The same action always has the same icon.
export const ACTION_ICONS = Object.freeze({
  compose: 'square-pen',
  reply: 'reply',
  replyAll: 'reply-all',
  forward: 'forward',
  forwardAttachment: 'copy-plus',
  // Open a sent message as a new one (Sent and its subfolders).
  editAsNew: 'pencil',
  // All mail with one address or domain.
  history: 'history',
  delete: 'trash-2',
  deleteNext: 'trash-2',
  move: 'folder-input',
  copy: 'copy',
  markRead: 'book-open-check',
  markUnread: 'book-x',
  flag: 'flag',
  unflag: 'flag-off',
  thread: 'list-tree',
  sort: 'arrow-down-wide-narrow',
  viewSource: 'file-code',
  print: 'printer',
  send: 'send',
  saveDraft: 'save',
  discard: 'circle-x',
  addSignature: 'signature',
  attach: 'paperclip',
  remove: 'x',
  close: 'x',
  ignore: 'x',
  sendReceipt: 'mail-check',
  showImages: 'eye',
  search: 'search',
  folders: 'folder',
  createFolder: 'folder-plus',
  rename: 'pencil',
  subscribe: 'bookmark',
  options: 'settings',
  filters: 'filter',
  addRule: 'plus',
  moveUp: 'arrow-up',
  moveDown: 'arrow-down',
  save: 'save',
  cancel: 'x',
  signOut: 'log-out',
  signIn: 'log-in',
  upload: 'upload',
  download: 'download',
  refresh: 'refresh-cw',
  // A menu of more actions (the message view on a phone).
  more: 'ellipsis-vertical',
  previous: 'chevron-left',
  back: 'arrow-left',
  // Back from a message to its list.
  backToList: 'list',
  next: 'chevron-right',
  expand: 'chevron-right',
  collapse: 'chevron-down',
  menu: 'chevron-down',
  password: 'key-round',
  theme: 'palette',
  identities: 'user',
  display: 'monitor',
  columns: 'columns-3',
  notifications: 'bell',
  // The AI pane toggle (phase 4): shown while the pane shows, and while hidden.
  assistant: 'bot',
  assistantOff: 'bot-off',
  // The AI pane: forget this chat and start a new one; compact the context.
  newChat: 'eraser',
  compact: 'shrink'
})

// Object name -> lucide icon, for things rather than actions.
export const OBJECT_ICONS = Object.freeze({
  inbox: 'inbox',
  drafts: 'file-pen',
  sent: 'send',
  trash: 'trash-2',
  spam: 'shield-alert',
  // Senders whose mail skips Spam.
  safe: 'shield-check',
  folder: 'folder',
  folderGroup: 'folder-tree',
  file: 'file',
  image: 'image',
  user: 'user',
  // A whole mail domain (the correspondence view).
  domain: 'globe',
  lock: 'lock',
  info: 'info',
  warning: 'triangle-alert',
  error: 'circle-alert',
  success: 'circle-check',
  priorityHigh: 'arrow-up',
  priorityLow: 'arrow-down',
  attachment: 'paperclip',
  flagged: 'flag',
  answered: 'reply',
  unseen: 'mail',
  empty: 'inbox',
  brand: 'ghost' // the ghost icon before the app name in the top bar
})

// Phase 4 additions that track K builds in 4.K. Until then the kit's own
// contract test reads WIDGETS, WIDGET_NAMES and ICON_NAMES, which leave them
// out, so it stays green. Everyone else codes against the *_ALL lists. When
// 4.K lands, K switches layers/kit/test/contract.test.js to WIDGETS_ALL,
// WIDGET_NAMES_ALL and ICON_NAMES_ALL, and the coordinator empties
// KIT_PENDING (then WIDGETS equals WIDGETS_ALL).
export const KIT_PENDING = Object.freeze({
  widgets: Object.freeze([]),
  props: Object.freeze({}),
  icons: Object.freeze([])
})

export const ICON_NAMES_ALL = Object.freeze([...new Set([...Object.keys(ACTION_ICONS), ...Object.keys(OBJECT_ICONS)])])
export const ICON_NAMES = Object.freeze(ICON_NAMES_ALL.filter(n => !KIT_PENDING.icons.includes(n)))

const iconProp = (required = true) => ({ type: 'String', required, values: 'ICON_NAMES' })
// values: 'ICON_NAMES' means any name in ICON_NAMES_ALL once 4.K lands.
const sizes = { type: 'String', default: 'md', values: ['sm', 'md'] }
const field = {
  label: { type: 'String', required: true, doc: 'Visible label; also the accessible name.' },
  hideLabel: { type: 'Boolean', default: false, doc: 'Keep the label for screen readers only.' },
  hint: { type: 'String', default: '' },
  error: { type: 'String', default: '', doc: 'Shown below the field in the error color; sets aria-invalid.' },
  disabled: { type: 'Boolean', default: false },
  id: { type: 'String', default: '', doc: 'Generated when empty.' },
  name: { type: 'String', default: '' },
  size: { type: 'String', default: 'md', values: ['sm', 'md'], doc: 'sm is a compact field (about 28px tall).' },
  labelPosition: { type: 'String', default: 'top', values: ['top', 'side'], doc: 'side puts the label beside the control; the label column width is the CSS variable --bm-label-width, so the fields of a form align.' }
}

// name -> { doc, props, emits, slots, exposes }
export const WIDGETS_ALL = Object.freeze({
  BmButton: {
    doc: 'Every button, with one look in every theme (variant is accepted but draws nothing different; size sm only lowers the height to that of sm fields). Every button shows a tooltip: title if given, else the label. Give a title that says what the button does when the label alone does not ("Flag: mark as important; other mail apps show it too"). An icon-only button needs title, which is also its aria-label. With to it is a link with the same look, pressed while its route is active. Inside an element with the class bm-compact-on-phone (also for BmMenuButton and BmTabs) a phone shows icons only; never restyle kit buttons with :deep.',
    props: {
      icon: iconProp(),
      label: { type: 'String', default: '' },
      title: { type: 'String', default: '', doc: 'The tooltip. Defaults to label. Required when label is empty.' },
      variant: { type: 'String', default: 'default', values: ['primary', 'default', 'danger', 'ghost'], doc: 'Deprecated: no visual effect.' },
      size: { ...sizes, doc: 'sm: 28 px tall, to line up with sm fields. Nothing else changes.' },
      type: { type: 'String', default: 'button', values: ['button', 'submit'] },
      disabled: { type: 'Boolean', default: false },
      busy: { type: 'Boolean', default: false, doc: 'Shows a spinner and blocks clicks.' },
      pressed: { type: 'Boolean', default: null, doc: 'Toggle state (aria-pressed). null for a plain button.' },
      to: { type: ['String', 'Object'], default: null, doc: 'A route: renders a router link with the button look, pressed while the route is active. Disabled or busy, it is a disabled button.' }
    },
    emits: { click: 'MouseEvent' },
    slots: {}
  },
  BmMenuButton: {
    doc: 'A BmButton that opens a menu (Move to, Sort, Priority). Arrow keys move, Enter picks, Escape closes.',
    props: {
      icon: iconProp(),
      label: { type: 'String', default: '' },
      title: { type: 'String', default: '' },
      items: { type: 'Array', required: true, doc: '[{ id, label, icon?, disabled?, checked?, level? }]. level indents folder trees.' },
      variant: { type: 'String', default: 'default', values: ['primary', 'default', 'danger', 'ghost'], doc: 'Deprecated: no visual effect.' },
      size: { ...sizes, doc: 'sm: 28 px tall, to line up with sm fields. Nothing else changes.' },
      disabled: { type: 'Boolean', default: false },
      align: { type: 'String', default: 'start', values: ['start', 'end'], doc: 'end: the menu lines up with the button\'s right edge (a button at the right of the window).' }
    },
    emits: { select: 'id of the picked item' },
    slots: {}
  },
  BmIcon: {
    doc: 'Renders a lucide icon from @lucide/vue. aria-hidden unless title is set.',
    props: {
      name: iconProp(),
      size: { type: 'Number', default: 16 },
      title: { type: 'String', default: '' }
    },
    emits: {},
    slots: {}
  },
  BmInput: {
    doc: 'One-line text field with label, hint and error.',
    props: {
      modelValue: { type: ['String', 'Number'], default: '' },
      ...field,
      type: { type: 'String', default: 'text', values: ['text', 'email', 'password', 'search', 'number', 'url'] },
      icon: iconProp(false),
      placeholder: { type: 'String', default: '' },
      autocomplete: { type: 'String', default: 'off', doc: 'For example "email", "username", "current-password".' },
      required: { type: 'Boolean', default: false },
      readonly: { type: 'Boolean', default: false },
      maxlength: { type: 'Number', default: null },
      multiple: { type: 'Boolean', default: false, doc: 'With type email: a comma-separated list.' },
      clearable: { type: 'Boolean', default: false, doc: 'A borderless X inside the right edge empties the field (update:modelValue ""). Disabled while the field is empty.' }
    },
    emits: { 'update:modelValue': 'string', enter: 'KeyboardEvent', blur: 'FocusEvent' },
    slots: {},
    exposes: { focus: '()', select: '()' }
  },
  BmTextarea: {
    doc: 'Multi-line text field. Compose uses it for the plain text body.',
    props: {
      modelValue: { type: 'String', default: '' },
      ...field,
      rows: { type: 'Number', default: 6 },
      placeholder: { type: 'String', default: '' },
      readonly: { type: 'Boolean', default: false },
      monospace: { type: 'Boolean', default: false },
      autosize: { type: 'Boolean', default: false }
    },
    emits: { 'update:modelValue': 'string', blur: 'FocusEvent' },
    slots: {},
    exposes: { focus: '()', setSelection: '(start, end)', getSelection: '() -> { start, end }' }
  },
  BmCheckbox: {
    doc: 'A checkbox with its label.',
    props: {
      modelValue: { type: 'Boolean', default: false },
      label: { type: 'String', required: true },
      hint: { type: 'String', default: '' },
      disabled: { type: 'Boolean', default: false },
      indeterminate: { type: 'Boolean', default: false }
    },
    emits: { 'update:modelValue': 'boolean' },
    slots: {}
  },
  BmSelect: {
    doc: 'Pick one value from a short list.',
    props: {
      modelValue: { type: ['String', 'Number'], default: null },
      ...field,
      options: { type: 'Array', required: true, doc: '[{ value, label, disabled? }]' },
      icon: iconProp(false),
      smallText: { type: 'Boolean', default: false, doc: 'Smaller text (0.875rem) in the same height, for a long list in a toolbar such as Move to folder.' }
    },
    emits: { 'update:modelValue': 'the value of the picked option' },
    slots: {}
  },
  BmCombobox: {
    doc: 'The From field. Lists entries. A fixed entry is used as it is. On a wildcard entry such as *@jo.example.com ' +
      'the user types only the part before the @. No other free text. modelValue is a complete address or "".',
    props: {
      modelValue: { type: 'String', default: '' },
      ...field,
      entries: { type: 'Array', required: true, doc: '[{ value: "a@b.c" or "*@b.c", label, hint? }]' },
      placeholder: { type: 'String', default: '' }
    },
    emits: { 'update:modelValue': 'complete address, or "" while the name part is empty', select: 'index of the entry' },
    slots: {},
    exposes: { focus: '()' }
  },
  BmFileDrop: {
    doc: 'Drop zone and file picker. Many files at once. With paste, pasted images arrive as files.',
    props: {
      label: { type: 'String', required: true },
      multiple: { type: 'Boolean', default: true },
      accept: { type: 'String', default: '' },
      paste: { type: 'Boolean', default: true },
      disabled: { type: 'Boolean', default: false }
    },
    emits: { files: 'File[]' },
    slots: { default: 'Extra content inside the zone, such as the chips.' }
  },
  BmFileChip: {
    doc: 'One attachment: name, size, upload progress and remove.',
    props: {
      name: { type: 'String', required: true },
      size: { type: 'Number', required: true, doc: 'Bytes.' },
      progress: { type: 'Number', default: null, doc: '0 to 100 while uploading; null when done.' },
      error: { type: 'String', default: '' },
      href: { type: 'String', default: '', doc: 'Download link when set.' },
      removable: { type: 'Boolean', default: true }
    },
    emits: { remove: '' },
    slots: {}
  },
  BmProgress: {
    doc: 'A progress bar.',
    props: {
      value: { type: 'Number', default: null, doc: '0 to 100; null is indeterminate.' },
      label: { type: 'String', required: true, doc: 'Accessible name.' },
      tone: { type: 'String', default: 'normal', values: ['normal', 'warning'], doc: 'warning draws the bar in the warning color (the AI context meter at 80%).' }
    },
    emits: {},
    slots: {}
  },
  BmDialog: {
    doc: 'Modal dialog with a focus trap. Escape and the close button emit close.',
    props: {
      open: { type: 'Boolean', required: true },
      title: { type: 'String', required: true },
      icon: iconProp(false),
      size: { type: 'String', default: 'md', values: ['sm', 'md', 'lg'] },
      closable: { type: 'Boolean', default: true }
    },
    emits: { close: '' },
    slots: { default: 'Body.', actions: 'Buttons, right aligned.' }
  },
  BmToast: {
    doc: 'One status message. Core shows toasts for this.$toast(); features rarely render it.',
    props: {
      message: { type: 'String', required: true },
      kind: { type: 'String', default: 'info', values: ['info', 'success', 'error'] },
      timeout: { type: 'Number', default: 5000, doc: 'ms; 0 stays until closed.' },
      actionLabel: { type: 'String', default: '' },
      actionIcon: iconProp(false)
    },
    emits: { close: '', action: '' },
    slots: {}
  },
  BmTooltip: {
    doc: 'Shows text on hover and focus of its trigger.',
    props: {
      text: { type: 'String', required: true },
      placement: { type: 'String', default: 'top', values: ['top', 'bottom', 'left', 'right'] }
    },
    emits: {},
    slots: { default: 'The trigger.' }
  },
  BmChip: {
    doc: 'A short text in a small box, such as a context chip in the AI pane, with an optional bare x (no button look) that removes it. The text is cut with an ellipsis when narrow.',
    props: {
      label: { type: 'String', required: true },
      removable: { type: 'Boolean', default: false },
      removeTitle: { type: 'String', default: '', doc: 'Tooltip and accessible name of the x, such as "Remove This message". Default: Remove <label>.' }
    },
    emits: { remove: '' },
    slots: {}
  },
  BmDisclosure: {
    doc: 'A tree expander: a bare chevron, right when closed and down when open, 16 px wide. Not a button look; only for expanding tree rows.',
    props: {
      expanded: { type: 'Boolean', required: true },
      title: { type: 'String', required: true, doc: 'The tooltip and accessible name, such as "Collapse Lists".' }
    },
    emits: { toggle: 'the new expanded state' },
    slots: {}
  },
  BmSortHeader: {
    doc: 'A table column header that sorts: bare header text (no button look), with an up or down arrow beside the sorted column. No side padding, so the text starts where the column text starts. Underlined on hover; the focus ring sits inside the cell.',
    props: {
      label: { type: 'String', required: true, doc: 'The column name; also the accessible name.' },
      direction: { type: 'String', default: null, values: ['asc', 'desc', null], doc: 'asc or desc on the sorted column, else null.' },
      title: { type: 'String', required: true, doc: 'The tooltip, such as "Sort by Subject".' },
      align: { type: 'String', default: 'start', values: ['start', 'end'], doc: 'end for a right-aligned column (dates, sizes): the arrow goes before the label, so the label ends where the column text ends.' }
    },
    emits: { sort: 'clicked; the caller picks the field and direction' },
    slots: {}
  },
  BmBadge: {
    doc: 'A count, such as unseen messages. Tabular digits. Hidden when count is 0 unless showZero.',
    props: {
      count: { type: 'Number', required: true },
      max: { type: 'Number', default: 99999 },
      kind: { type: 'String', default: 'default', values: ['default', 'accent'] },
      label: { type: 'String', default: '', doc: 'Accessible text, such as "3 unseen".' },
      showZero: { type: 'Boolean', default: false }
    },
    emits: {},
    slots: {}
  },
  BmVirtualList: {
    doc: 'Fixed-height rows, smooth with 200 rows and threads. Up and Down move the selection, Enter opens, Shift and Ctrl extend it.',
    props: {
      items: { type: 'Array', required: true },
      itemKey: { type: 'String', default: 'id' },
      itemHeight: { type: 'Number', required: true, doc: 'px' },
      selected: { type: 'Array', default: [], doc: 'Selected keys.' },
      active: { type: ['String', 'Number'], default: null, doc: 'Key of the open row.' },
      overscan: { type: 'Number', default: 10 },
      label: { type: 'String', required: true, doc: 'Accessible name of the list.' }
    },
    emits: { 'update:selected': 'keys[]', open: 'key', reachEnd: '' },
    slots: { default: 'Scoped: { item, index, selected, active }. One row.', empty: 'Shown when items is empty.' },
    exposes: { scrollToKey: '(key)' }
  },
  BmTable: {
    doc: 'The one table look: header row on --bm-list-header, zebra rows on --bm-alt-row, the same cell padding, no outer border or rounded corners, a sideways scroll when too wide. Wraps a real table (thead, tbody, tfoot) or markup that marks its parts with bm-table__head, bm-table__row and bm-table__cell (an editable grid list). Outside the kit every table sits directly in bm-table (scripts/check-controls.js).',
    props: {
      lines: { type: 'Boolean', default: true, doc: 'A 1px --bm-border line under every row. Off: zebra only.' }
    },
    emits: {},
    slots: { default: 'A table, or rows marked with the bm-table__ classes.' }
  },
  BmSplitPane: {
    doc: 'Resizable panes side by side. sizes holds the widths of every pane but the last, in px.',
    props: {
      sizes: { type: 'Array', required: true },
      min: { type: 'Number', default: 120 },
      label: { type: 'String', default: '', doc: 'Empty: the kit\'s own text (kit.resize) in the UI language.' }
    },
    emits: { 'update:sizes': 'number[] after a drag ends' },
    slots: { pane1: 'First pane.', pane2: 'Second pane.', pane3: 'Third pane, optional.' }
  },
  BmTabs: {
    doc: 'Tabs. Arrow keys move between tabs.',
    props: {
      modelValue: { type: 'String', required: true, doc: 'Id of the active tab.' },
      tabs: { type: 'Array', required: true, doc: '[{ id, label, icon? }]' },
      orientation: { type: 'String', default: 'horizontal', values: ['horizontal', 'vertical'] },
      label: { type: 'String', required: true },
      compactOnPhone: { type: 'Boolean', default: false, doc: 'Phones show the tabs as icons only. Only the tab list: buttons in the panel keep their labels.' }
    },
    emits: { 'update:modelValue': 'tab id' },
    slots: { default: 'The active panel.' }
  },
  BmEmptyState: {
    doc: 'Shown for an empty folder or list.',
    props: {
      icon: iconProp(),
      title: { type: 'String', required: true },
      text: { type: 'String', default: '' }
    },
    emits: {},
    slots: { actions: 'Optional buttons.' }
  },
  BmMarkdown: {
    doc: 'Chat Markdown as safe text (phase 4, the AI pane): paragraphs, bold, italic, lists, inline code and code blocks. ' +
      'No raw HTML (shown as text), no images, and a link shows as its text with the URL as plain text, never as a live link. ' +
      'A citation [[ref]] renders through the citation slot; without the slot it shows as plain text.',
    props: {
      source: { type: 'String', required: true, doc: 'The Markdown text.' }
    },
    emits: {},
    slots: { citation: 'Scoped: { ref } for each [[ref]] citation, such as a chip that opens the message.' }
  },
  BmSpinner: {
    doc: 'Loading indicator.',
    props: {
      label: { type: 'String', default: '', doc: 'Empty: the kit\'s own text (kit.loading) in the UI language.' },
      size: { type: 'String', default: 'md', values: ['sm', 'md', 'lg'] }
    },
    emits: {},
    slots: {}
  }
})

export const WIDGET_NAMES_ALL = Object.freeze(Object.keys(WIDGETS_ALL))

// WIDGETS_ALL without what KIT_PENDING lists.
export const WIDGETS = Object.freeze(Object.fromEntries(Object.entries(WIDGETS_ALL)
  .filter(([name]) => !KIT_PENDING.widgets.includes(name))
  .map(([name, w]) => {
    const drop = KIT_PENDING.props[name]
    if (!drop) return [name, w]
    return [name, Object.freeze({ ...w, props: Object.fromEntries(Object.entries(w.props).filter(([p]) => !drop.includes(p))) })]
  })))

export const WIDGET_NAMES = Object.freeze(Object.keys(WIDGETS))

// Kebab-case name as used in Pug: BmFileChip -> bm-file-chip.
export const kebab = name => name.replace(/[A-Z]/g, (c, i) => (i ? '-' : '') + c.toLowerCase())
