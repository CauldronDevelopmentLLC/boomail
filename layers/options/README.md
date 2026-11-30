# options

The options layer owns the Options page at `/options/<panel>`. It shows one tab per entry in `this.$registry.optionsPanels`. Other layers add tabs with `registerOptionsPanel()` (theme, password, notifications).

Its own panels:

| Panel | Edits |
| --- | --- |
| `compose` Compose (first) | `identities`: the addresses (address or `*@domain`), each with its own name, signature and Reply-To, and one default. A row shows the address (the default highlighted), up/down arrows and a trash button (asks first; the last address stays); clicking the row opens the edit dialog (`AddressDialog.vue`), New address opens it empty. The dialog changes the form; the action bar's Save stores it. Older shapes are read through `migrate()`. `signature`: enabled, sigFirst (a "-- " line goes in the signature text). `compose`: citation style, include self in Reply all, read receipt default. |
| `display` Messages | `display`: time zone, date and hour format, page size; it keeps `theme` and `language`. `list.columns`: which columns show, and their order. |

Files:

- `plugins/options.js` registers the nav item, the panels and the messages (`panels.js`, `messages.js`).
- `pages/options/[panel].vue` is the host. Sections come in `order`: Compose 50, Messages 150, Theme 200, Folders 350, Filters 360, Notifications 600, Password 900. A layer that is not built registers nothing, so its section is missing. An old id from `OPTIONS_PANEL_ALIASES` (identities, folder-display, columns) goes to its new section. An unknown panel shows the first section. Only the section body scrolls. `pages/options/index.vue` goes to the first panel.
- `mixins/prefsPanel.js` is the save logic every panel shares. A panel merges its fields into the stored section, so keys it does not edit stay as they are.
- `format.js` has small helpers: time zones, date examples, column order.

The layer has no server routes. Panels save through `this.$prefs.set()`, which core sends as `PUT /api/prefs`.

Test: `npx vitest run layers/options`. The tests stub the kit widgets with `test/kit-stubs.js`.
