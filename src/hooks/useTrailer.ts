import { useQuery } from '@tanstack/react-query'
import { fetchTrailer } from '@/lib/trailer'

/** The title's trailer: undefined while it's looked up, null when there's none. */
export function useTrailer(kind: 'movie' | 'tv', id: number, enabled = true) {
  return useQuery({
    queryKey: ['trailer', kind, id],
    queryFn: () => fetchTrailer(kind, id),
    enabled: enabled && id > 0,
    staleTime: 24 * 60 * 60 * 1000,
    retry: 1,
  }).data
}
