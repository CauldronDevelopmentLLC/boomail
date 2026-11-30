// Fixes windows-1252 decoding in Node 20 for the whole server (postal-mime
// included). See ../lib/cp1252.js.
import { installCp1252 } from '../lib/cp1252.js'

installCp1252()

export default defineNitroPlugin(() => {
  installCp1252()
})
