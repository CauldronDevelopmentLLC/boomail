// aria-describedby for a control inside KitField (ids follow KitField's).
export function describedBy(id, hint, error) {
  const ids = [hint && id + '-hint', error && id + '-error'].filter(Boolean)
  return ids.length ? ids.join(' ') : null
}
