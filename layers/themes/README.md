# themes

The themes layer owns the theme tokens as CSS custom properties, the seven built-in themes (Light, Dark, System, Slashdot, Boo 2, Dompie, Black Bean Burrito), site themes from /etc/boomail/themes/, the contrast check and the theme picker options panel. Token names come from shared/theme-tokens.js.

## Files

| Path | What it does |
| --- | --- |
| `themes/*.json` | Built-in theme files. `themes/index.js` lists them. System has no file: it uses Light or Dark, following `prefers-color-scheme`. |
| `lib/convert.js` | Turns a SquirrelMail theme PHP file into a theme file. Reads the PHP as text. Missing colors get SquirrelMail's defaults. |
| `lib/contrast.js` | Fills in the neutral tokens and runs the contrast check. A text color below 4.5:1 moves toward black or white until it passes. Returns every change. |
| `lib/css.js` | Writes the tokens as `--bm-*` custom properties into `<style id="bm-theme">` and sets `<html data-bm-theme>`. |
| `stores/themes.js` | Client store: theme list, the theme in use, apply. Unknown ids use System. Site themes override built-in ids. |
| `lib/setup.js`, `plugins/themes.js` | Plugin `themes:theme`. Registers the panel, adds messages, applies `display.theme`, follows changes and loads site themes from `GET /api/themes` after login. |
| `components/ThemePicker.vue`, `registration.js` | The Theme options panel, with a small preview of each theme. Saves `display.theme`. |
| `server/utils/site-themes.js`, `server/plugins/site-themes.js`, `server/api/themes.get.js` | Loads site themes at startup from `runtimeConfig.themesDir` (env `NUXT_THEMES_DIR`, default `/etc/boomail/themes`). Bad files are skipped and logged. `GET /api/themes` (themes.list) returns them. |
| `bin/convert-squirrelmail-theme.js` | CLI for site admins. See below. |

## Add a site theme

Write a JSON file that matches `theme` in shared/theme-tokens.js and put it in `/etc/boomail/themes/`. Restart boomail. A file with a built-in id replaces that theme. The id `system` is reserved.

To convert an old SquirrelMail theme:

```sh
node layers/themes/bin/convert-squirrelmail-theme.js boo.php boo "Boo" > boo.json
```

## Tests

```sh
npx vitest run layers/themes
```

Set `BOOMAIL_SM_DIR` to a copy of `opt/squirrelmail` to also check every built-in color against the SquirrelMail source files.
