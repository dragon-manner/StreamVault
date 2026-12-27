import { expect, test } from 'bun:test'
import type { Media } from './config'
import { suggestions } from './suggestions'

const title = (id: number, vote_count = 1000, poster_path: string | null = '/p.jpg') => ({ id, vote_count, poster_path }) as Media

test('recommendations keep their order; the best known similar titles fill in', () => {
  const recommendations = { results: [title(3, 150), title(1, 9000), title(9, 5), title(8, 900, null)] }
  const similar = { results: [title(1), title(5, 200), title(6, 4000)] }
  expect(suggestions({ recommendations, similar }, 9).map((m) => m.id)).toEqual([3, 1, 6, 5])
  expect(suggestions({ recommendations, similar }, 2).map((m) => m.id)).toEqual([3, 1])
  expect(suggestions({}, 9)).toEqual([])
})
