// GET /api/themes: the site themes loaded at startup (server/plugins/site-themes.js).

import { list } from '#shared/api/themes.js'
import { getSiteThemes } from '../utils/site-themes.js'

export default defineApiRoute(list, async () => ({ themes: await getSiteThemes() }))
