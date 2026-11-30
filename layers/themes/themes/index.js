// The built-in themes. System is not a file: it uses Light or Dark,
// following the browser's prefers-color-scheme.

import light from './light.json'
import dark from './dark.json'
import slashdot from './slashdot.json'
import boo2 from './boo2.json'
import dompie from './dompie.json'
import blackBeanBurrito from './black-bean-burrito.json'

export const SYSTEM_ID = 'system'
export const SYSTEM = Object.freeze({ id: SYSTEM_ID, name: 'System', system: true, light: 'light', dark: 'dark' })

export const BUILTIN_THEMES = Object.freeze([light, dark, slashdot, boo2, dompie, blackBeanBurrito])
