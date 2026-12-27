import { describe, expect, it } from 'bun:test'
import { updateOrInsert } from './updateOrInsert'

/** A table with one possible row, answering the way PostgREST does. */
function table(row: number | null) {
  const state = { row, asked: [] as string[] }
  const update = (value: number) => async () => {
    state.asked.push('update')
    if (state.row === null) return { data: [], error: null }
    state.row = value
    return { data: [value], error: null }
  }
  const insert = (value: number) => async () => {
    state.asked.push('insert')
    if (state.row !== null) return { data: null, error: { code: '23505', message: 'duplicate key' } }
    state.row = value
    return { data: [value], error: null }
  }
  return { state, update, insert }
}

describe('updateOrInsert', () => {
  it('changes a row that is there, and adds one that is not', async () => {
    const there = table(1)
    expect((await updateOrInsert(there.update(2), there.insert(2))).data).toEqual([2])
    expect(there.state.asked).toEqual(['update'])

    const missing = table(null)
    expect((await updateOrInsert(missing.update(2), missing.insert(2))).data).toEqual([2])
    expect(missing.state).toEqual({ row: 2, asked: ['update', 'insert'] })
  })

  it('two saves at once: both succeed, on one row', async () => {
    const { state, update, insert } = table(null)
    const answers = await Promise.all([updateOrInsert(update(1), insert(1)), updateOrInsert(update(2), insert(2))])
    expect(answers.map((a) => a.error)).toEqual([null, null])
    expect(state.row).toBe(2)
  })

  it('passes any other failure on', async () => {
    const down = async () => ({ data: null, error: { code: '08006', message: 'connection failure' } })
    expect((await updateOrInsert(down, down)).error?.code).toBe('08006')
  })
})
