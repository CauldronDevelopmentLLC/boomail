# kit

The kit layer owns every widget, the icon list and the `/dev/kit` gallery. Feature layers use these widgets instead of raw `button`, `input`, `select`, `textarea` and `dialog` tags. Kit imports only from `shared/`.

## Contents

| Path | What it is |
| --- | --- |
| `components/Bm*.vue` | The widgets in `shared/kit-api.js` (`WIDGETS_ALL`). Nuxt registers them by name (`BmButton`, `bm-button` in Pug). |
| `icons.js` | The only file that imports `@lucide/vue`. Re-exports `ACTION_ICONS` and `OBJECT_ICONS`; `ICON_NAMES` is every name (`ICON_NAMES_ALL`); `iconComponent(name)` returns the lucide component. |
| `lib/markdown.js` | `parseMarkdown(source)`: chat Markdown to plain data for BmMarkdown. Our own parser, linear time, no HTML. |
| `lib/KitMarkdownList.vue`, `lib/KitMarkdownInline.vue` | Internal parts of BmMarkdown. Not registered as components. |
| `pages/dev/kit.vue` | The `/dev/kit` gallery. It shows every widget and its main states. |
| `lib/widgets.js` | `KIT_COMPONENTS`: every widget by name, for tests and the gallery. |
| `lib/files.js` | `formatSize(bytes)`, `acceptMatches(file, accept)`, `namePasted(file)`. |
| `lib/address.js` | `matchEntry(entries, address)` and `cleanLocal(text)` for wildcard From entries. |
| `lib/KitField.vue`, `lib/field.js`, `lib/focus.js`, `lib/id.js` | Internal helpers. Not registered as components. |
| `styles/kit.styl` | Stylus helpers: `tint()`, `focus-ring()`, `sr-only()`, `button-look()`, field mixins, `$font-sans` and `$font-mono`. |
| `styles/base.styl` | Global base font for the whole app, loaded by `nuxt.config.js`. |

## Rules

- Icons: pass an action name (`reply`) or an object name (`inbox`), never a lucide name. The same action always has the same icon.
- Colors: only `var(--bm-*)` theme tokens from `shared/theme-tokens.js`. `test/styles.test.js` fails on any other color.
- Every widget works with the keyboard and shows a focus ring.
- Buttons have one look (`button-look()`): BmButton, BmMenuButton and BmTabs tabs draw the same box, border, font and states in every theme. `variant` draws nothing different; `size="sm"` only lowers the height to that of sm fields. A pressed toggle, the active route of a link button (`to`) and the selected tab look the same.
- Icons only on phones: put the class `bm-compact-on-phone` on a container. Its buttons and tabs with icons then show the icon only below 700 px; the label stays as the accessible name and the tooltip. Pages never restyle kit buttons with `:deep` (`scripts/check-controls.js` fails on it).

## BmMarkdown

It draws paragraphs, bold, italic, ordered and unordered lists (nested up to 4 deep), inline code and fenced code blocks. A `#` heading shows as a bold paragraph, and `---` draws nothing. Raw HTML stays visible text. A link shows as `text (url)` and an image as `alt (url)`, never as a live link or a loaded image. Each `[[ref]]` goes to the `citation` slot as `{ ref }`; without the slot it stays text. It renders only text nodes and its own elements, never `v-html`.

```pug
bm-markdown(:source="answer")
  template(#citation="{ ref }")
    citation-chip(:message-ref="ref")
```

## Keyboard

| Widget | Keys |
| --- | --- |
| BmMenuButton | Down or Up opens. Up, Down, Home, End move. Letters jump. Enter or Space picks. Escape closes. |
| BmCombobox | Down or Alt+Down opens. Up, Down, Home, End move. Enter picks. Escape closes. On a fixed entry, letters jump. On a wildcard entry, you type only the name; `@` does nothing. |
| BmVirtualList | Up, Down, Page Up, Page Down, Home, End move and select. Shift extends. Ctrl moves without selecting. Space toggles. Ctrl+A selects all. Enter opens. Click selects, double click opens. |
| BmTabs | Left and Right (Up and Down when vertical), Home, End. |
| BmSplitPane | Focus a divider. Left and Right resize by 16 px, with Shift by 64 px. Home and End go to the limits. |
| BmDialog | Tab stays inside. Escape closes. |
| BmTooltip, BmToast | Escape hides. |

## Tests

```
npx vitest run layers/kit
```

`test/contract.test.js` checks every widget against `shared/kit-api.js` (`WIDGETS_ALL`, `WIDGET_NAMES_ALL`, `ICON_NAMES_ALL`): names, props, defaults, allowed values, emits and exposed methods. `test/markdown.test.js` covers BmMarkdown, including hostile input.
