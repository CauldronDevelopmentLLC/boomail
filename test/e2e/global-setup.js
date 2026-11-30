// Before every run: a reused dev server (scripts/e2e-server.js) keeps the
// fake mail world in memory, so put it back to the fixtures. A fresh server
// and a staging URL (BOOMAIL_E2E_URL) need nothing; the route answers 404
// outside a dev server on the fake backend.
export default async function globalSetup(config) {
  if (process.env.BOOMAIL_E2E_URL) return
  const base = config.projects[0].use.baseURL
  const r = await fetch(new URL('api/e2e/reset', base), { method: 'POST' }).catch(() => null)
  if (r && !r.ok && r.status !== 404) throw new Error(`e2e reset failed: ${r.status}`)
}
