import { queryOptions } from '@tanstack/react-query'
import { fetchMediaDetails } from './api'
import type { MediaMode } from './config'

/**
 * A title's details, for its page and for whatever leads there (the hover
 * preview, the hero's next slide), so opening it afterwards is instant.
 *
 * A lookup that failed is an error here, never an answer: kept as one, a title
 * a card merely looked up while the backend was down wouldn't open later.
 */
export const mediaDetailsQuery = (kind: string | undefined, id: string | number) =>
  queryOptions({
    queryKey: ['mediaDetails', kind, String(id)],
    queryFn: async () => {
      const media = await fetchMediaDetails(kind as MediaMode, Number(id))
      if (!media) throw new Error(`No details for ${kind} ${id}`)
      return media
    },
    // As long as the backend keeps them
    staleTime: 2 * 60 * 60 * 1000,
    gcTime: 4 * 60 * 60 * 1000,
    retry: 1,
  })
