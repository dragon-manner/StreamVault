import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { trailerUrl, type Trailer } from '@/lib/trailer'

interface TrailerDialogProps {
  trailer: Trailer | null | undefined
  title: string
  open: boolean
  onClose: () => void
}

/** The whole trailer, over the page. Escape, the close button or a click beside it closes it. */
export function TrailerDialog({ trailer, title, open, onClose }: TrailerDialogProps) {
  if (!trailer) return null
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="animate-fade fixed inset-0 z-[200] bg-black/90" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="dark animate-fade fixed left-1/2 top-1/2 z-[201] w-[min(calc(100vw-1.5rem),72rem,calc((100dvh-9rem)*16/9))] -translate-x-1/2 -translate-y-1/2 outline-none"
        >
          <div className="mb-3 flex items-center gap-3">
            <DialogPrimitive.Title className="min-w-0 flex-1 truncate text-base font-semibold text-white">
              {title} — Trailer
            </DialogPrimitive.Title>
            <DialogPrimitive.Close aria-label="Close trailer" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20">
              <X className="h-5 w-5" />
            </DialogPrimitive.Close>
          </div>
          <div className="aspect-video overflow-hidden rounded-xl bg-black ring-1 ring-white/10">
            <iframe
              src={trailerUrl(trailer.key)}
              title={`${title} — trailer`}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="h-full w-full border-0"
            />
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
