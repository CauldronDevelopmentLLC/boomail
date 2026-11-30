// Site themes (layer themes). Built-in themes ship with the client; site
// themes come from /etc/boomail/themes and reach the browser through this route.

import * as s from '../schema.js'
import { endpoint } from './common.js'
import { theme } from '../theme-tokens.js'

export const list = endpoint({
  id: 'themes.list', method: 'GET', path: '/api/themes', layer: 'themes',
  doc: 'Site themes loaded at startup. Built-in themes are not included.',
  response: s.object({ themes: s.array(theme, { max: 200 }) })
})
