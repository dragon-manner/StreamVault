import { afterEach, describe, expect, it } from 'bun:test'
import { QueryClient } from '@tanstack/react-query'
import { mediaDetailsQuery } from './mediaDetails'

const realFetch = globalThis.fetch
const answer = (body: unknown, status = 200) => (globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch)

describe('mediaDetailsQuery', () => {
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it("doesn't keep a refusal as the title's details", async () => {
    const client = new QueryClient()
    const query = { ...mediaDetailsQuery('movie', 27205), retry: false }
    answer({ error: 'Too many requests, please try again later.' }, 429)
    await expect(client.fetchQuery(query)).rejects.toThrow()
    expect(client.getQueryData(query.queryKey)).toBeUndefined()

    // Asked again, it's there: nothing of the refusal is left in the way
    answer({ id: 27205, title: 'Inception', runtime: 148 })
    expect((await client.fetchQuery(query)).runtime).toBe(148)
  })
})
