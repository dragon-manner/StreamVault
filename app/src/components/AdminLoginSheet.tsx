import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2 } from '@/components/icons'
import { adminLogin, setAdminToken } from '@/lib/api'
import { errorMessage } from '@/lib/utils'
import { AdminActivationEffect } from '@/components/admin/AdminActivationEffect'
import { Button } from './kit'
import { Sheet } from './Sheet'

/**
 * The admin's code entry, as one of the app's sheets. It stands in for the
 * website's centred dialog everywhere the app asks for the code, the shared
 * Premium pane included (see the alias in vite.config.ts), so it takes the
 * same props.
 */
export default function AdminLoginSheet({ isOpen, onClose, onSuccess }: { isOpen: boolean; onClose: () => void; onSuccess: () => void }) {
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [activating, setActivating] = useState(false)

  const close = () => {
    if (loading || activating) return
    setCode('')
    setError('')
    onClose()
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (code.length !== 6) return setError('Enter the 6-digit code')
    setLoading(true)
    try {
      const { token } = await adminLogin(code)
      setAdminToken(token)
      setCode('')
      // The reveal plays first; it hands control back when it's done
      setActivating(true)
    } catch (err: unknown) {
      setError(errorMessage(err, 'Invalid code. Please try again.'))
    } finally {
      setLoading(false)
    }
  }

  const finish = () => {
    setActivating(false)
    onSuccess()
    onClose()
  }

  return (
    <>
      <Sheet open={isOpen && !activating} onOpenChange={(open) => !open && close()} title="Admin Access" description="The code from your authenticator app">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <input
            type="password"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            aria-label="Authenticator Code"
            placeholder="000000"
            maxLength={6}
            value={code}
            disabled={loading}
            onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
            className="h-12 w-full rounded-full bg-fill text-center font-mono text-[20px] tracking-[0.5em] text-white outline-none placeholder:text-white/30 focus:ring-2 focus:ring-tint disabled:opacity-50"
          />
          {error && (
            <p role="alert" className="t-footnote text-center text-ios-red">
              {error}
            </p>
          )}
          <Button type="submit" variant="tinted" size="lg" disabled={loading} className="w-full">
            {loading ? <Loader2 className="animate-spin" /> : 'Sign In'}
          </Button>
          <p className="t-footnote text-center text-label-2">3 attempts per 15 minutes.</p>
        </form>
      </Sheet>
      {createPortal(
        <div className="pointer-events-none relative z-[500]">
          <AdminActivationEffect active={activating} onComplete={finish} />
        </div>,
        document.body
      )}
    </>
  )
}
