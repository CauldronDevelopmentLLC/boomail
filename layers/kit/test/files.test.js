// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import BmFileChip from '#layers/kit/components/BmFileChip.vue'
import BmFileDrop from '#layers/kit/components/BmFileDrop.vue'
import BmProgress from '#layers/kit/components/BmProgress.vue'
import { acceptMatches, formatSize, namePasted } from '#layers/kit/lib/files.js'

afterEach(() => { document.body.innerHTML = '' })

const file = (name, type = 'application/octet-stream', size = 3) => new File(['x'.repeat(size)], name, { type })

function dropEvent(type, files) {
  const e = new Event(type, { bubbles: true, cancelable: true })
  e.dataTransfer = { files, types: ['Files'], dropEffect: 'none' }
  return e
}

function pasteEvent(files, text = '') {
  const e = new Event('paste', { bubbles: true, cancelable: true })
  e.clipboardData = { files, items: [], getData: () => text }
  return e
}

describe('file helpers', () => {
  it('formats sizes', () => {
    expect(formatSize(0)).toBe('0 B')
    expect(formatSize(1023)).toBe('1023 B')
    expect(formatSize(1536)).toBe('1.5 KB')
    expect(formatSize(40960000)).toBe('39 MB')
    expect(formatSize(-1)).toBe('')
  })

  it('matches accept lists like the browser', () => {
    expect(acceptMatches(file('a.PDF', 'application/pdf'), '.pdf')).toBe(true)
    expect(acceptMatches(file('a.png', 'image/png'), 'image/*')).toBe(true)
    expect(acceptMatches(file('a.txt', 'text/plain'), 'image/*, .pdf')).toBe(false)
    expect(acceptMatches(file('a.txt', 'text/plain'), '')).toBe(true)
  })

  it('names pasted images uniquely', () => {
    const f = namePasted(file('image.png', 'image/png'), 1)
    expect(f.name).toMatch(/^pasted-\d{8}-\d{6}-2\.png$/)
    expect(f.type).toBe('image/png')
    const named = file('scan.png', 'image/png')
    expect(namePasted(named)).toBe(named)
  })
})

describe('BmFileDrop', () => {
  it('opens the picker from its button and emits every picked file', async () => {
    const w = mount(BmFileDrop, { props: { label: 'Attach' }, attachTo: document.body })
    const input = w.find('input[type="file"]')
    expect(input.attributes('multiple')).toBeDefined()
    let clicked = 0
    input.element.click = () => { clicked++ }
    await w.find('button').trigger('click')
    expect(clicked).toBe(1)
    const files = [file('a.txt'), file('b.txt')]
    Object.defineProperty(input.element, 'files', { value: files, configurable: true })
    await input.trigger('change')
    expect(w.emitted('files')).toEqual([[files]])
    w.unmount()
  })

  it('takes many dropped files and shows the drag state', async () => {
    const w = mount(BmFileDrop, { props: { label: 'Attach' } })
    w.element.dispatchEvent(dropEvent('dragenter', []))
    await w.vm.$nextTick()
    expect(w.classes()).toContain('bm-file-drop--over')
    const files = [file('1.bin'), file('2.bin'), file('3.bin')]
    w.element.dispatchEvent(dropEvent('drop', files))
    await w.vm.$nextTick()
    expect(w.classes()).not.toContain('bm-file-drop--over')
    expect(w.emitted('files')[0][0]).toHaveLength(3)
  })

  it('filters by accept and keeps one file when multiple is off', () => {
    const w = mount(BmFileDrop, { props: { label: 'Photo', accept: 'image/*', multiple: false } })
    w.element.dispatchEvent(dropEvent('drop', [file('a.txt', 'text/plain'), file('b.png', 'image/png'), file('c.jpg', 'image/jpeg')]))
    expect(w.emitted('files')[0][0].map(f => f.name)).toEqual(['b.png'])
  })

  it('ignores drops when disabled', () => {
    const w = mount(BmFileDrop, { props: { label: 'Attach', disabled: true } })
    w.element.dispatchEvent(dropEvent('drop', [file('a.txt')]))
    expect(w.emitted('files')).toBeUndefined()
    expect(w.find('button').attributes('disabled')).toBeDefined()
  })

  it('turns pasted images into files', () => {
    const w = mount(BmFileDrop, { props: { label: 'Attach' }, attachTo: document.body })
    const e = pasteEvent([file('image.png', 'image/png')])
    document.body.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    const [files] = w.emitted('files')[0]
    expect(files[0].name).toMatch(/^pasted-.*\.png$/)
    w.unmount()
  })

  it('leaves text pastes into fields alone, and does nothing with paste off', () => {
    const w = mount(BmFileDrop, { props: { label: 'Attach' }, attachTo: document.body })
    const ta = document.createElement('textarea')
    document.body.appendChild(ta)
    ta.dispatchEvent(pasteEvent([file('image.png', 'image/png')], 'some text'))
    expect(w.emitted('files')).toBeUndefined()
    w.unmount()

    const off = mount(BmFileDrop, { props: { label: 'Attach', paste: false }, attachTo: document.body })
    document.body.dispatchEvent(pasteEvent([file('image.png', 'image/png')]))
    expect(off.emitted('files')).toBeUndefined()
    off.unmount()
  })

  it('stops listening for paste after unmount', () => {
    const w = mount(BmFileDrop, { props: { label: 'Attach' }, attachTo: document.body })
    w.unmount()
    document.body.dispatchEvent(pasteEvent([file('image.png', 'image/png')]))
    expect(w.emitted('files')).toBeUndefined()
  })

  it('renders its slot inside the zone', () => {
    const w = mount(BmFileDrop, { props: { label: 'Attach' }, slots: { default: '<span class="chip">a.txt</span>' } })
    expect(w.find('.bm-file-drop__content .chip').exists()).toBe(true)
  })
})

describe('BmFileChip', () => {
  it('shows name, size and a remove button that emits remove', async () => {
    const w = mount(BmFileChip, { props: { name: 'report.pdf', size: 1536 } })
    expect(w.text()).toContain('report.pdf')
    expect(w.text()).toContain('1.5 KB')
    const btn = w.find('button')
    expect(btn.attributes('aria-label')).toBe('Remove report.pdf')
    await btn.trigger('click')
    expect(w.emitted('remove')).toHaveLength(1)
  })

  it('shows progress while uploading', () => {
    const w = mount(BmFileChip, { props: { name: 'a.jpg', size: 10, progress: 40 } })
    const bar = w.find('[role="progressbar"]')
    expect(bar.attributes('aria-valuenow')).toBe('40')
    expect(w.attributes('aria-busy')).toBe('true')
  })

  it('shows an error, a download link, and can hide remove', () => {
    const w = mount(BmFileChip, { props: { name: 'a.mov', size: 10, progress: 50, error: 'Too large.', href: '/api/part?x=1', removable: false } })
    expect(w.find('[role="alert"]').text()).toBe('Too large.')
    expect(w.find('[role="progressbar"]').exists()).toBe(false)
    expect(w.find('a').attributes('href')).toBe('/api/part?x=1')
    expect(w.find('a').attributes('download')).toBe('a.mov')
    expect(w.find('button').exists()).toBe(false)
  })
})

describe('BmProgress', () => {
  it('reports a value from 0 to 100', () => {
    const w = mount(BmProgress, { props: { value: 140, label: 'Upload' } })
    expect(w.attributes('role')).toBe('progressbar')
    expect(w.attributes('aria-label')).toBe('Upload')
    expect(w.attributes('aria-valuenow')).toBe('100')
    expect(w.find('.bm-progress__bar').attributes('style')).toContain('width: 100%')
  })

  it('is indeterminate when value is null', () => {
    const w = mount(BmProgress, { props: { label: 'Working' } })
    expect(w.attributes('aria-valuenow')).toBeUndefined()
    expect(w.classes()).toContain('bm-progress--indeterminate')
  })

  it('draws the warning tone only when asked', async () => {
    const w = mount(BmProgress, { props: { value: 42, label: '42% of context' } })
    expect(w.classes()).not.toContain('bm-progress--warning')
    await w.setProps({ value: 86, tone: 'warning' })
    expect(w.classes()).toContain('bm-progress--warning')
    expect(w.attributes('aria-valuenow')).toBe('86')
  })
})
