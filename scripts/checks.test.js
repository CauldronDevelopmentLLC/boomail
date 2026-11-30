import { describe, it, expect } from 'vitest'
import { checkFile } from './check-controls.js'
import { checkVue, checkPath } from './check-lang.js'
import { checkPackage, checkLock } from './check-deps.js'

const vue = pug => `<template lang="pug">\n${pug}\n</template>\n\n<script>\nexport default {}\n</script>\n`

describe('check-controls', () => {
  it('rejects raw controls outside the kit, with line numbers', () => {
    const p = checkFile('layers/mail/components/X.vue', vue('div\n  button.x Go\n  input(v-model="a")\n  p: select\n  textarea\n  dialog'))
    expect(p.map(x => x.line)).toEqual([3, 4, 5, 6, 7])
    expect(p[0].message).toMatch(/Raw <button>/)
  })
  it('catches component(is="button")', () => {
    expect(checkFile('layers/mail/X.vue', vue('component(is="input")'))).toHaveLength(1)
  })
  it('allows raw controls in the kit', () => {
    expect(checkFile('layers/kit/components/BmButton.vue', vue('button(:class="cls")\n  slot'))).toEqual([])
  })
  it('requires an icon on buttons everywhere', () => {
    expect(checkFile('layers/kit/X.vue', vue('BmButton(label="x")'))).toHaveLength(1)
    expect(checkFile('layers/mail/X.vue', vue('bm-button(title="x")\nbm-menu-button.y(:items="i")'))).toHaveLength(2)
    expect(checkFile('layers/mail/X.vue', vue('bm-button(icon="reply" label="Reply")\nBmButton.a(:icon="i")\nbm-menu-button(v-bind:icon="m")'))).toEqual([])
  })
  const withStyle = (pug, styl) => `${vue(pug)}\n<style lang="stylus" scoped>\n${styl}\n</style>\n`
  it('rejects :deep() rules that restyle kit buttons outside the kit', () => {
    const p = checkFile('layers/mail/X.vue', withStyle('div', '.a\n  color red\n@media (max-width: 600px)\n  .v :deep(.bm-button__label)\n    display none\n  .v :deep(.bm-tabs__tab > span)\n    display none'))
    expect(p.map(x => x.line)).toEqual([13, 15])
    expect(p[0].message).toMatch(/:deep\(\) rule restyles a kit button/)
    expect(checkFile('layers/mail/X.vue', withStyle('div', '.v :deep(.bm-tabs__list)\n  gap 0\n.v :deep(.bm-checkbox__label)\n  color red'))).toEqual([])
    expect(checkFile('layers/kit/components/X.vue', withStyle('div', '.v :deep(.bm-button)\n  color red'))).toEqual([])
  })
  it('rejects look properties set on a kit button through its class; layout is fine', () => {
    const pug = 'div\n  bm-button.sort(icon="sort" label="Sort")\n  bm-button(icon="x" title="X" class="close")'
    const bad = checkFile('layers/mail/X.vue', withStyle(pug, '.head .sort\n  border-color transparent\n  &:hover\n    background transparent\n.close\n  padding 0'))
    expect(bad.map(x => x.message)).toEqual([
      '.sort sets border-color, background on a kit button. Buttons have one look; change the kit instead.',
      '.close sets padding on a kit button. Buttons have one look; change the kit instead.'
    ])
    expect(checkFile('layers/mail/X.vue', withStyle(pug, '.sort\n  max-width 100%\n  margin-left auto\n  flex none\n.sorted\n  color red'))).toEqual([])
  })
  it('rejects links styled as buttons', () => {
    const p = checkFile('layers/core/X.vue', vue('nav\n  nuxt-link.nav-item(to="/")\n  router-link(class="btn" to="/")\n  a.button-like(href="#")\n  a.brand(href="/")\n  router-link.subject(to="/")'))
    expect(p.map(x => x.line)).toEqual([3, 4, 5])
    expect(p[0].message).toMatch(/Link styled as a button \(\.nav-item\)/)
  })
  it('requires every table outside the kit to sit directly in bm-table', () => {
    const p = checkFile('layers/mail/X.vue', vue('div\n  table.a\n    tr\n  section\n    table.b\n  p: table.c\nbm-table\n  div\n    table.d'))
    expect(p.map(x => x.line)).toEqual([3, 6, 7, 10])
    expect(p[0].message).toMatch(/A table outside bm-table/)
    expect(checkFile('layers/mail/X.vue', vue('section\n  bm-table.wrap(:lines="false")\n    table.t\n      tbody\n  BmTable\n    table\n  bm-table\n    ol\n      li.bm-table__row'))).toEqual([])
    expect(checkFile('layers/kit/components/X.vue', vue('table'))).toEqual([])
  })
  it('ignores HTML templates (check-lang rejects them) and reports Pug errors', () => {
    expect(checkFile('layers/mail/X.vue', '<template><button/></template>')).toEqual([])
    expect(checkFile('layers/mail/X.vue', vue('div(class="x"'))[0].message).toMatch(/does not parse/)
  })
})

describe('check-lang', () => {
  it('rejects script setup, TypeScript, setup(), HTML templates and plain CSS', () => {
    const src = '<template>\n<div/>\n</template>\n<script setup lang="ts">\n</script>\n<style scoped>\n</style>\n'
    expect(checkVue(src).map(p => p.message)).toEqual([
      '<script setup> is not allowed. Use the Options API.',
      'TypeScript is not allowed.',
      'Templates are Pug: <template lang="pug">.',
      'Styles are Stylus: <style lang="stylus" scoped>.'
    ])
    expect(checkVue('<template lang="pug">\np\n</template>\n<script>\nexport default {\n  setup() {}\n}\n</script>\n')[0].message)
      .toMatch(/setup\(\) option/)
  })
  it('accepts an Options API component', () => {
    expect(checkVue('<template lang="pug">\np\n</template>\n<script>\nexport default { data() { return {} } }\n</script>\n<style lang="stylus" scoped>\np\n  color red\n</style>\n')).toEqual([])
  })
  it('rejects TypeScript files, tsconfig and composables', () => {
    expect(checkPath('layers/mail/x.ts')).toHaveLength(1)
    expect(checkPath('types/x.d.ts')).toHaveLength(1)
    expect(checkPath('tsconfig.json')).toHaveLength(1)
    expect(checkPath('layers/mail/composables/useX.js')).toHaveLength(1)
    expect(checkPath('layers/mail/plugins/x.js')).toEqual([])
  })
})

describe('check-deps', () => {
  it('allows only listed, exactly pinned packages', () => {
    expect(checkPackage({ dependencies: { nuxt: '4.3.1' }, devDependencies: { vitest: '3.2.7' } })).toEqual([])
    expect(checkPackage({ dependencies: { zod: '3.0.0', vue: '^3.5.0' } })).toHaveLength(2)
    expect(checkPackage({ devDependencies: { typescript: '5.0.0' } })).toHaveLength(1)
  })
  it('finds banned packages in the lockfile and counts production packages', () => {
    const r = checkLock({ packages: { '': {}, 'node_modules/a': {}, 'node_modules/b': { dev: true }, 'node_modules/x/node_modules/dompurify': {} } })
    expect(r.prod).toBe(2)
    expect(r.problems[0]).toMatch(/dompurify/)
  })
})
