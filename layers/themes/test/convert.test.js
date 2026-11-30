import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import * as s from '#shared/schema.js'
import { theme as themeSchema, THEME_TOKENS } from '#shared/theme-tokens.js'
import { parseSquirrelMailColors, squirrelMailToTheme, SQUIRRELMAIL_THEME_IDS } from '../lib/convert.js'
import { BUILTIN_THEMES } from '../themes/index.js'

const byId = Object.fromEntries(BUILTIN_THEMES.map(t => [t.id, t]))

describe('SquirrelMail theme conversion', () => {
  it('reads $color lines and skips comments', () => {
    const php = `<?php
/* $color[0] = '#111111'; */
// $color[1] = '#222222';
$color[0]   = '#DCDCDC'; // (light gray) TitleBar
$color[3]="#abc";
# $color[4] = '#333333';
$color[12]  = '#eaeaea';`
    expect(parseSquirrelMailColors(php)).toEqual({ 0: '#dcdcdc', 3: '#aabbcc', 12: '#eaeaea' })
  })

  it('maps $color[n] to tokens and fills SquirrelMail defaults', () => {
    const t = squirrelMailToTheme("$color[0] = '#010203'; $color[10] = '#0a0a0a';", { id: 'x', name: 'X' })
    expect(s.check(themeSchema, t).errors).toEqual([])
    expect(t.base).toBe('light')
    expect(t.colors.titleBar).toBe('#010203')
    expect(t.colors.accent).toBe('#0a0a0a')
    expect(t.colors.quote1).toBe('#800000')
    expect(t.colors.quote2).toBe('#ff0000')
    expect(t.colors.noSelectFolder).toBe('#002266')
    expect(Object.keys(t.colors)).toEqual(Object.keys(THEME_TOKENS))
  })

  it('ships the four SquirrelMail themes with the plan ids', () => {
    expect(Object.values(SQUIRRELMAIL_THEME_IDS).sort()).toEqual(['black-bean-burrito', 'boo2', 'dompie', 'slashdot'])
    for (const id of Object.values(SQUIRRELMAIL_THEME_IDS)) expect(byId[id]).toBeTruthy()
  })

  it('matches the Boo 2 example in plan #spec-themes', () => {
    expect(byId.boo2.colors).toMatchObject({
      titleBar: '#e56f7f', error: '#ff0000', folderPane: '#5e3819', background: '#ffffff', listHeader: '#e56f7f',
      folderText: '#ffffff', link: '#222222', text: '#000000', accent: '#a12b3b', specialFolder: '#e56f7f',
      altRow: '#eeeeee', quote1: '#800000', quote2: '#ff0000', noSelectFolder: '#ffdd11'
    })
  })

  it('keeps the exact source colors', () => {
    expect(byId.slashdot.colors).toMatchObject({ titleBar: '#dcdcdc', folderPane: '#006668', link: '#004949',
      accent: '#666666', specialFolder: '#770000', altRow: '#eaeaea', quote1: '#800000', noSelectFolder: '#ababab' })
    expect(byId.dompie.colors).toMatchObject({ titleBar: '#999999', folderPane: '#294763', folderText: '#ffffff',
      accent: '#294763', specialFolder: '#a7c5f3', noSelectFolder: '#788dd0' })
    expect(byId['black-bean-burrito'].colors).toMatchObject({ titleBar: '#595959', error: '#ff7171', background: '#000000',
      listHeader: '#373700', text: '#d0d0d0', link: '#cfcfa0', accent: '#292929', specialFolder: '#aaaa44',
      altRow: '#202020', quote1: '#ff7733', quote2: '#ff3377', noSelectFolder: '#414141' })
  })

  // The SquirrelMail sources are not in the repo. When a copy is present,
  // set BOOMAIL_SM_DIR to its opt/squirrelmail directory to check every value.
  const SM = process.env.BOOMAIL_SM_DIR
  const sources = {
    slashdot: 'latest/themes/slashdot_theme.php',
    dompie: 'latest/themes/dompie_theme.php',
    'black-bean-burrito': 'latest/themes/black_bean_burrito_theme.php',
    boo2: 'overlay/themes/boo2.php'
  }
  // Deliberate differences from the SquirrelMail source (user decisions).
  const OVERRIDES = {
    dompie: { accent: '#294763' } // $color[10] is #c0c0c0; too faint for buttons and selection
  }
  it('lists each deliberate difference from SquirrelMail', () => {
    expect(byId.dompie.colors.accent).toBe('#294763')
    expect(byId.dompie.source).toMatch(/#c0c0c0 to #294763/)
  })
  it.skipIf(!SM || !existsSync(`${SM}/overlay/themes/boo2.php`))('equals a fresh conversion of the source files', () => {
    for (const [id, file] of Object.entries(sources)) {
      const fresh = squirrelMailToTheme(readFileSync(`${SM}/${file}`, 'utf8'), { id, name: 'x' })
      expect(byId[id].colors, id).toMatchObject({ ...fresh.colors, ...OVERRIDES[id] })
    }
  })

  it('every built-in theme file passes the schema', () => {
    expect(BUILTIN_THEMES.map(t => t.id)).toEqual(['light', 'dark', 'slashdot', 'boo2', 'dompie', 'black-bean-burrito'])
    for (const t of BUILTIN_THEMES) expect(s.check(themeSchema, t).errors, t.id).toEqual([])
  })
})
