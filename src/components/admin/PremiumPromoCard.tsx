import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift, Loader2 } from '@/components/icons'
import { toast } from 'sonner'
import { AdminApiError, fetchAdminSettings, setPremiumPromo, type AdminSettings } from '@/lib/api'
import { daysWord, promoDaysLeft, promoEndDay, promoRunning, PREMIUM_PROMO_QUERY_KEY } from '@/lib/premiumPromo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const PROMO_DEFAULT_DAYS = 10
const PROMO_MAX_DAYS = 90

/** A whole number of days from 1 to 90 typed in the box, or null. */
function parsePromoDays(text: string): number | null {
  const days = Number(text.trim())
  return Number.isInteger(days) && days >= 1 && days <= PROMO_MAX_DAYS ? days : null
}

/**
 * Premium free for everyone: for the days the admin picks, anyone in the
 * StreamVault app plays Premium — no sign-in, no approval — and the app says
 * so once when it opens. When it ends (or is stopped), accounts the admin
 * approved keep Premium; everyone else loses it. See lib/premiumPromo.
 */
export function PremiumPromoCard() {
  const queryClient = useQueryClient()
  const { data, error, isLoading } = useQuery({ queryKey: ['admin-settings'], queryFn: fetchAdminSettings, retry: false })
  const [daysText, setDaysText] = useState(String(PROMO_DEFAULT_DAYS))
  const mutation = useMutation({
    mutationFn: setPremiumPromo,
    onSuccess: (next, change) => {
      queryClient.setQueryData<AdminSettings>(['admin-settings'], (old) => ({ premiumPausedForAll: false, ...old, ...next }))
      void queryClient.invalidateQueries({ queryKey: [PREMIUM_PROMO_QUERY_KEY] })
      toast.success(
        'stop' in change
          ? 'Free Premium stopped. Approved accounts keep it.'
          : `Premium is free for everyone in the app until ${promoEndDay(next.premiumPromo.endsAt!)}`
      )
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Could not change the setting'),
  })

  const promo = data?.premiumPromo
  const running = promoRunning(promo)
  const days = parsePromoDays(daysText)
  const migrationMissing = error instanceof AdminApiError && error.code === 'migration_required'
  const paused = data?.premiumPausedForAll ?? false
  const busy = isLoading || migrationMissing || mutation.isPending

  return (
    <section aria-label="Premium free for everyone" className="mb-10 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-center gap-4">
        <span
          className={cn(
            'flex h-11 w-11 shrink-0 items-center justify-center rounded-full',
            running ? 'bg-emerald-500/15 text-emerald-500' : 'bg-muted text-muted-foreground'
          )}
          aria-hidden="true"
        >
          <Gift className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-muted-foreground">Premium free for everyone</p>
          <p className="text-lg font-semibold" role="status">
            {isLoading
              ? 'Checking…'
              : running && promo?.endsAt
                ? `On until ${promoEndDay(promo.endsAt)} · ${daysWord(promoDaysLeft(promo.endsAt))} left`
                : 'Off'}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {paused && running
              ? 'Premium is paused for everyone above, which holds this too. Turn Premium back on for it to work.'
              : 'Anyone in the app plays Premium, no sign-in needed. When it ends, only the accounts you approved keep it.'}
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <label htmlFor="promo-days" className="text-sm text-muted-foreground">
          {running ? 'Change to' : 'Free for'}
        </label>
        <Input
          id="promo-days"
          type="number"
          inputMode="numeric"
          min={1}
          max={PROMO_MAX_DAYS}
          value={daysText}
          onChange={(e) => setDaysText(e.target.value)}
          className="w-20"
          aria-invalid={days === null}
        />
        <span className="text-sm text-muted-foreground">days from now</span>
        <Button size="sm" disabled={busy || days === null} onClick={() => days !== null && mutation.mutate({ days })}>
          {mutation.isPending && !('stop' in (mutation.variables ?? {})) && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {running ? 'Change' : 'Make Premium free for everyone'}
        </Button>
        {running && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => mutation.mutate({ stop: true })}>
            {mutation.isPending && 'stop' in (mutation.variables ?? {}) && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Stop now
          </Button>
        )}
      </div>
    </section>
  )
}
