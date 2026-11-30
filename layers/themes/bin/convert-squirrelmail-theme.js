#!/usr/bin/env node
// Converts one SquirrelMail theme PHP file to a boomail theme JSON file.
// The PHP is read as text and never run.
//
//   node layers/themes/bin/convert-squirrelmail-theme.js boo.php boo "Boo" > /etc/boomail/themes/boo.json

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { squirrelMailToTheme } from '../lib/convert.js'

const [file, id, name, base = 'light'] = process.argv.slice(2)
if (!file || !id || !name) {
  console.error('Usage: convert-squirrelmail-theme.js <theme.php> <id> <name> [light|dark]')
  process.exit(2)
}
const out = squirrelMailToTheme(readFileSync(file, 'utf8'), { id, name, base, source: `SquirrelMail ${basename(file)}` })
process.stdout.write(JSON.stringify(out, null, 2) + '\n')
