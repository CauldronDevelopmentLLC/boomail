import { describe, it, expect } from 'vitest'
import { toRows, toRules, newRow, move, remove, localErrors, parseField, matching, folderOptions, sameRules } from '../lib/rules.js'
import { register, PANEL, SAFE_PANEL } from '../lib/register.js'
import FilterEditor from '../components/FilterEditor.vue'
import SafeSenders from '../components/SafeSenders.vue'
import { createPluginStubs } from '#shared/plugins.js'

const R = [
  { field: 'tocc', value: 'fsb@fsb.example', folder: 'Lists.FSB' },
  { field: 'header', header: 'List-Id', value: 'pcb', folder: 'Lists.HomebrewPCB' }
]

describe('rule rows', () => {
  it('round-trip and get unique keys', () => {
    const rows = toRows(R)
    expect(new Set(rows.map(r => r.key)).size).toBe(2)
    expect(toRules(rows)).toEqual(R)
    expect(sameRules(toRules(rows), R)).toBe(true)
  })

  it('drop the header unless the field is header, and trim it', () => {
    const rows = toRows(R)
    rows[0].header = 'stale'
    rows[1].header = '  X-Y '
    expect(toRules(rows)).toEqual([R[0], { ...R[1], header: 'X-Y' }])
  })

  it('move, and stay put at the ends', () => {
    const rows = toRows([...R, { field: 'from', value: 'c', folder: 'C' }])
    expect(move(rows, 0, 1).map(r => r.value)).toEqual(['pcb', 'fsb@fsb.example', 'c'])
    expect(move(rows, 2, -1).map(r => r.value)).toEqual(['fsb@fsb.example', 'c', 'pcb'])
    expect(move(rows, 0, -1)).toBe(rows)
    expect(move(rows, 2, 1)).toBe(rows)
    expect(remove(rows, 1).map(r => r.value)).toEqual(['fsb@fsb.example', 'c'])
  })

  it('find empty parts', () => {
    const rows = [newRow('F'), { ...newRow('F'), field: 'header', value: 'x' }, { ...newRow(''), value: 'x' }, { ...newRow('F'), value: 'ok' }]
    const e = localErrors(rows)
    expect(Object.values(e).map(x => x.part)).toEqual(['value', 'header', 'folder'])
    expect(e[rows[3].key]).toBeUndefined()
  })

  it('parse error fields', () => {
    expect(parseField('rules[12]')).toEqual({ index: 12, part: null })
    expect(parseField('rules[0].value')).toEqual({ index: 0, part: 'value' })
    expect(parseField('rules')).toBe(null)
    expect(parseField(undefined)).toBe(null)
  })

  it('match text, header and folder', () => {
    const rows = toRows(R)
    expect(matching(rows, '')).toEqual([0, 1])
    expect(matching(rows, 'FSB')).toEqual([0])
    expect(matching(rows, 'list-id')).toEqual([1])
    expect(matching(rows, 'nothing')).toEqual([])
  })

  it('match 1,700 rows fast', () => {
    const rows = toRows(Array.from({ length: 1700 }, (_, i) => ({ field: 'from', value: `a${i}@x.org`, folder: `F${i}` })))
    const t0 = performance.now()
    expect(matching(rows, 'a169')).toHaveLength(11)
    expect(performance.now() - t0).toBeLessThan(50)
  })

  it('list target folders in tree order, groups disabled, and keep missing ones', () => {
    const f = (path, name, extra = {}) => ({ path, name, parent: null, level: 0, role: null, subscribed: true, noSelect: false, ...extra })
    const folders = [
      f('Lists', 'Lists', { noSelect: true }),
      f('Lists.L10', 'L10', { parent: 'Lists' }),
      f('Lists.L2', 'L2', { parent: 'Lists' }),
      f('Trash', 'Trash', { role: 'trash' }),
      f('INBOX', 'INBOX', { role: 'inbox' }),
      f('Old', 'Old', { subscribed: false }),
      f('Used', 'Used', { subscribed: false })
    ]
    const rows = toRows([...R, { field: 'from', value: 'x', folder: 'Gone' }, { field: 'from', value: 'y', folder: 'Used' }])
    const opts = folderOptions(folders, rows, (k, p) => `${k}:${p.folder}`)
    // INBOX, special folders, then by name (2 before 10); unsubscribed only when a rule uses it.
    expect(opts.map(o => o.value)).toEqual(['INBOX', 'Trash', 'Lists', 'Lists.L2', 'Lists.L10', 'Used', 'Lists.FSB', 'Lists.HomebrewPCB', 'Gone'])
    expect(opts.find(o => o.value === 'Lists').disabled).toBe(true)
    expect(opts.find(o => o.value === 'Lists.L2').label).toBe('\u00a0\u00a0L2')
    expect(opts.at(-1).label).toBe('filters.missingFolder:Gone')
  })

  it('sort a stand-in parent by name, not by the real folder role', () => {
    const f = (path, name, extra = {}) => ({ path, name, parent: null, level: 0, role: null, subscribed: true, noSelect: false, ...extra })
    const folders = [
      f('INBOX', 'INBOX', { role: 'inbox' }),
      f('Archive', 'Archive'),
      // An unsubscribed Trash with a subscribed child: its stand-in has role null.
      f('Trash', 'Trash', { role: 'trash', subscribed: false }),
      f('Trash.Old', 'Old', { parent: 'Trash' }),
      f('Sent', 'Sent', { role: 'sent' })
    ]
    const opts = folderOptions(folders)
    expect(opts.map(o => o.value)).toEqual(['INBOX', 'Sent', 'Archive', 'Trash', 'Trash.Old'])
    expect(opts.find(o => o.value === 'Trash').disabled).toBe(true)
  })

  it('show an unsubscribed parent as a group', () => {
    const folders = [
      { path: 'A', name: 'A', parent: null, level: 0, role: null, subscribed: false, noSelect: false },
      { path: 'A.B', name: 'B', parent: 'A', level: 1, role: null, subscribed: true, noSelect: false }
    ]
    const opts = folderOptions(folders)
    expect(opts).toEqual([
      { value: 'A', label: 'A', disabled: true },
      { value: 'A.B', label: '\u00a0\u00a0B' }
    ])
  })
})

describe('register', () => {
  it('adds the Options panel and the text, and no nav item', () => {
    const stubs = createPluginStubs()
    register(stubs)
    expect(stubs.$registry.optionsPanels).toEqual([{ ...PANEL, component: FilterEditor }, { ...SAFE_PANEL, component: SafeSenders }])
    expect(PANEL).toMatchObject({ id: 'filters', icon: 'filters', order: 360 })
    expect(SAFE_PANEL).toMatchObject({ id: 'safe', icon: 'safe', order: 365 })
    expect(stubs.$t(SAFE_PANEL.label)).toBe('Safe senders')
    expect(stubs.$registry.nav).toEqual([])
    expect(stubs.$t('filters.nav')).toBe('Filters')
  })
})
