import { Link } from 'react-router-dom'
import { CardCaption } from '@/components/media/CardCaption'
import { getImageSrcSet, getImageUrl } from '@/lib/api'
import type { Media } from '@/lib/config'
import { cn, watchPath } from '@/lib/utils'

interface MoreLikeThisProps {
  kind: 'movie' | 'tv'
  titles: Media[]
  className?: string
  gridClassName: string
  /** Title, year and rating under each poster — there's room on a desktop. */
  captions?: boolean
}

/** Titles like the one on screen, each a tap away from its own page. */
export function MoreLikeThis({ kind, titles, className, gridClassName, captions = false }: MoreLikeThisProps) {
  if (titles.length === 0) return null

  return (
    <section aria-label="More like this" className={className}>
      <h2 className="text-[17px] font-bold md:text-xl">More like this</h2>
      <ul className={cn('mt-3 grid md:mt-4', gridClassName)}>
        {titles.map((item) => {
          const name = item.title || item.name || ''
          return (
            <li key={item.id} className="group min-w-0">
              <Link
                to={watchPath(kind, item.id, name)}
                aria-label={name}
                className="block aspect-[2/3] overflow-hidden rounded-md bg-white/[0.06] outline-none ring-white tap-scale focus-visible:ring-2 md:rounded-lg"
              >
                <img
                  src={getImageUrl(item.poster_path, 'thumbnail')}
                  srcSet={captions ? getImageSrcSet(item.poster_path, 'poster') : undefined}
                  sizes={captions ? '180px' : undefined}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover transition-transform duration-500 ease-out md:group-hover:scale-[1.04]"
                />
              </Link>
              {captions && (
                <CardCaption kind={kind} id={item.id} title={name} date={item.release_date || item.first_air_date} rating={item.vote_average} />
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
