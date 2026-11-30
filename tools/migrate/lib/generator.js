// The Sieve generator boomail runs when a user saves filters (plan #spec-sieve),
// shared with the filters layer through shared/sieve.js.

import { generate } from '#shared/sieve.js'

export async function loadGenerator() {
  return { generate: rules => generate(rules).script, source: 'shared/sieve.js' }
}
