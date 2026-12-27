/** Postgres: a row with this key is already there. */
const UNIQUE_VIOLATION = '23505'

interface Answer<Row> {
  data: Row[] | null
  error: { code?: string; message: string } | null
}

/**
 * Write a row that may or may not be there yet: change it, else add it. When
 * another request adds it in between the two, this one's change goes over it
 * rather than failing — two saves of one title come moments apart when a
 * viewer leaves a film (the player closing, then the page).
 */
export async function updateOrInsert<Row>(update: () => PromiseLike<Answer<Row>>, insert: () => PromiseLike<Answer<Row>>): Promise<Answer<Row>> {
  const updated = await update()
  if (updated.error || updated.data?.length) return updated
  const inserted = await insert()
  return inserted.error?.code === UNIQUE_VIOLATION ? update() : inserted
}
