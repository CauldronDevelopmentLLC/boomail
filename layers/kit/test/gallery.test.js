// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { WIDGET_NAMES_ALL as WIDGET_NAMES } from '#shared/kit-api.js'
import { href } from '#shared/routes.js'
import { KIT_COMPONENTS } from '#layers/kit/lib/widgets.js'
import KitGallery from '#layers/kit/pages/dev/kit.vue'

afterEach(() => { document.body.innerHTML = '' })

describe('/dev/kit gallery', () => {
  it('is the kitGallery route', () => {
    expect(href('kitGallery')).toBe('/dev/kit')
  })

  it('shows every widget', async () => {
    const w = mount(KitGallery, { attachTo: document.body })
    // The dialog renders only when open.
    await w.findAll('button').find(b => b.text() === 'Delete folder').trigger('click')
    for (const name of WIDGET_NAMES) {
      expect(w.findAllComponents(KIT_COMPONENTS[name]).length, name).toBeGreaterThan(0)
    }
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    w.unmount()
  })

  it('gives every kit button and splitter handle a tooltip', async () => {
    const w = mount(KitGallery, { attachTo: document.body })
    await w.findAll('button').find(b => b.text() === 'Delete folder').trigger('click')
    const controls = [...document.querySelectorAll('button, [role="separator"], [role="tab"]')]
    expect(controls.length).toBeGreaterThan(30)
    for (const el of controls) {
      expect((el.getAttribute('title') || '').trim(), el.outerHTML.slice(0, 120)).not.toBe('')
    }
    w.unmount()
  })
})
