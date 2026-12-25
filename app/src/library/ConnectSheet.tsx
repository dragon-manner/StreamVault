/** Connecting a Jellyfin or Plex server, one step at a time. */

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { AnimatePresence, m } from 'framer-motion'
import { ExternalLink, Loader2 } from 'lucide-react'
import { openExternal } from '@app/native/platform'
import { Sheet } from '@app/components/Sheet'
import { Button, ListRow, ListSection, SegmentedControl, TextField } from '@app/components/kit'
import { EASE_OUT } from '@app/lib/motion'
import { addServers } from './connections'
import { findJellyfin, quickConnectJellyfin, signInJellyfin, type FoundJellyfin } from './jellyfin'
import { PLEX_LINK_URL, linkPlex } from './plex'
import type { ServerConnection } from './types'

type Step = { at: 'choose' } | { at: 'address' } | { at: 'sign-in'; server: FoundJellyfin } | { at: 'plex' }

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.')

export function ConnectSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [step, setStep] = useState<Step>({ at: 'choose' })
  useEffect(() => {
    if (open) setStep({ at: 'choose' })
  }, [open])

  const done = (servers: ServerConnection[]) => {
    addServers(servers)
    toast.success(servers.length === 1 ? `${servers[0].name} is connected` : `${servers.length} servers are connected`)
    onOpenChange(false)
  }

  const title = step.at === 'choose' ? 'Add a Server' : step.at === 'plex' ? 'Connect Plex' : step.at === 'sign-in' ? step.server.name : 'Connect Jellyfin'
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={title}>
      <AnimatePresence mode="wait" initial={false}>
        <m.div key={step.at} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18, ease: EASE_OUT }}>
          {step.at === 'choose' && (
            <ListSection footer="Your films and shows stay on your server. StreamVault plays them from there and keeps your place." className="mb-0">
              <ListRow onClick={() => setStep({ at: 'address' })} label="Jellyfin" detail="With your server’s address" />
              <ListRow onClick={() => setStep({ at: 'plex' })} label="Plex" detail="With a code at plex.tv/link" />
            </ListSection>
          )}
          {step.at === 'address' && <JellyfinAddress onFound={(server) => setStep({ at: 'sign-in', server })} />}
          {step.at === 'sign-in' && <JellyfinSignIn server={step.server} onDone={(server) => done([server])} />}
          {step.at === 'plex' && <PlexLink onDone={done} />}
        </m.div>
      </AnimatePresence>
    </Sheet>
  )
}

function Problem({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="t-footnote -mt-4 mb-5 px-1 text-ios-red">
      {text}
    </p>
  ) : null
}

function JellyfinAddress({ onFound }: { onFound: (server: FoundJellyfin) => void }) {
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || !address.trim()) return
    setBusy(true)
    setProblem(null)
    try {
      onFound(await findJellyfin(address))
    } catch (err) {
      setProblem(messageOf(err))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      <ListSection footer="It’s what you open Jellyfin with on this network.">
        <TextField label="Address" value={address} onChange={setAddress} placeholder="192.168.1.20" autoFocus inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" />
      </ListSection>
      <Problem text={problem} />
      <Button type="submit" size="lg" disabled={busy || !address.trim()} className="w-full">
        {busy ? <Loader2 className="animate-spin" /> : null}
        {busy ? 'Looking for it…' : 'Continue'}
      </Button>
    </form>
  )
}

function JellyfinSignIn({ server, onDone }: { server: FoundJellyfin; onDone: (server: ServerConnection) => void }) {
  const [way, setWay] = useState<'code' | 'password'>(server.quickConnect ? 'code' : 'password')
  return (
    <>
      {server.quickConnect && (
        <SegmentedControl
          layoutId="jellyfin-way"
          className="mb-6"
          value={way}
          onChange={setWay}
          options={[
            { id: 'code', label: 'Quick Connect' },
            { id: 'password', label: 'Password' },
          ]}
        />
      )}
      {way === 'code' ? (
        <LinkCode
          start={(onCode, signal) => quickConnectJellyfin(server, onCode, signal)}
          onDone={onDone}
          text="In Jellyfin, open your profile, choose Quick Connect and enter this code."
        />
      ) : (
        <PasswordForm server={server} onDone={onDone} />
      )}
    </>
  )
}

function PasswordForm({ server, onDone }: { server: FoundJellyfin; onDone: (server: ServerConnection) => void }) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    setProblem(null)
    try {
      onDone(await signInJellyfin(server, name.trim(), password))
    } catch (err) {
      setProblem(messageOf(err))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      <ListSection footer="Your password goes to your server once and isn’t kept.">
        <TextField label="Name" value={name} onChange={setName} autoFocus autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        <TextField label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" enterKeyHint="go" />
      </ListSection>
      <Problem text={problem} />
      <Button type="submit" size="lg" disabled={busy || !name.trim()} className="w-full">
        {busy ? <Loader2 className="animate-spin" /> : null}
        {busy ? 'Signing in…' : 'Sign In'}
      </Button>
    </form>
  )
}

function PlexLink({ onDone }: { onDone: (servers: ServerConnection[]) => void }) {
  return (
    <LinkCode start={linkPlex} onDone={onDone} text="Open plex.tv/link, sign in to Plex and enter this code.">
      <Button variant="tinted" size="lg" onClick={() => void openExternal(PLEX_LINK_URL)} className="w-full">
        <ExternalLink /> Open plex.tv/link
      </Button>
    </LinkCode>
  )
}

/** A code to enter elsewhere, waiting until it has been. */
function LinkCode<T>({ start, onDone, text, children }: { start: (onCode: (code: string) => void, signal: AbortSignal) => Promise<T>; onDone: (result: T) => void; text: string; children?: React.ReactNode }) {
  const [code, setCode] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const latest = useRef({ start, onDone })
  latest.current = { start, onDone }
  useEffect(() => {
    const controller = new AbortController()
    setCode(null)
    setProblem(null)
    latest.current
      .start((value) => !controller.signal.aborted && setCode(value), controller.signal)
      .then(
        (result) => !controller.signal.aborted && latest.current.onDone(result),
        (err: unknown) => !controller.signal.aborted && setProblem(messageOf(err))
      )
    return () => controller.abort()
  }, [round])

  if (problem)
    return (
      <div className="pt-2 text-center">
        <p role="alert" className="t-subhead mb-5 text-label-2">
          {problem}
        </p>
        <Button variant="tinted" onClick={() => setRound((n) => n + 1)}>
          Get a New Code
        </Button>
      </div>
    )
  return (
    <div className="text-center">
      <p className="t-subhead mx-auto max-w-sm text-label-2">{text}</p>
      <div className="my-6 flex h-14 items-center justify-center" aria-live="polite">
        {code ? (
          <m.p initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.25, ease: EASE_OUT }} className="select-text pl-[0.22em] text-[44px] font-bold uppercase leading-none tracking-[0.22em] tabular-nums">
            {code}
          </m.p>
        ) : (
          <Loader2 className="h-7 w-7 animate-spin text-label-2" />
        )}
      </div>
      {children}
      <p className="t-footnote mt-4 text-label-2">{code ? 'Waiting for you to enter it…' : 'Getting a code…'}</p>
    </div>
  )
}
