/** An item's own subtitles, in the shape the player's menu and overlay take (hooks/useSubtitles does it for searched ones). */

import { useCallback, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { PlayerSubtitles } from '@/hooks/useSubtitles'
import { orderLanguages, parseSubtitles, readSubtitlePrefs, storeSubtitlePrefs, type SubtitlePrefs } from '@/lib/subtitles'
import type { LibrarySubtitle } from './types'

const NONE: LibrarySubtitle[] = []

export function useLibrarySubtitles(subtitles: LibrarySubtitle[] = NONE): PlayerSubtitles {
  const [prefs, setPrefs] = useState<SubtitlePrefs>(readSubtitlePrefs)
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [delay, setDelayValue] = useState(0)

  const languages = useMemo(() => {
    const byCode = new Map<string, { code: string; name: string; options: { id: string; release: string; hearingImpaired: boolean }[] }>()
    for (const s of subtitles) {
      const entry = byCode.get(s.language) ?? { code: s.language, name: s.name, options: [] }
      entry.options.push({ id: s.id, release: s.name, hearingImpaired: /\b(sdh|hearing)\b/i.test(s.name) })
      byCode.set(s.language, entry)
    }
    return orderLanguages([...byCode.values()], prefs.language)
  }, [subtitles, prefs.language])

  const language = prefs.language && languages.some((l) => l.code === prefs.language) ? prefs.language : null
  const options = languages.find((l) => l.code === language)?.options ?? []
  const option = options.find((o) => o.id === (language ? picked[language] : undefined)) ?? options[0] ?? null
  const url = subtitles.find((s) => s.id === option?.id)?.url

  const { data, isPending } = useQuery({
    queryKey: ['library-subtitle', url],
    queryFn: async ({ signal }) => {
      const res = await fetch(url!, { signal })
      if (!res.ok) throw new Error(`Subtitles answered ${res.status}`)
      return parseSubtitles(await res.text())
    },
    enabled: !!url,
    staleTime: Infinity,
  })

  const save = useCallback((change: (p: SubtitlePrefs) => SubtitlePrefs) => {
    setPrefs((prev) => {
      const next = change(prev)
      storeSubtitlePrefs(next)
      return next
    })
  }, [])

  return useMemo<PlayerSubtitles>(
    () => ({
      status: subtitles.length ? 'ready' : 'none',
      summary: subtitles.length ? (languages.find((l) => l.code === language)?.name ?? 'Off') : 'None',
      languages,
      language,
      option,
      track: data ?? null,
      loadingTrack: !!url && isPending,
      delay,
      size: prefs.size,
      style: prefs.style,
      select: (code, optionId) => {
        save((p) => ({ ...p, language: code, lastLanguage: code ?? p.lastLanguage }))
        if (code && optionId) setPicked((p) => ({ ...p, [code]: optionId }))
      },
      toggle: () => save((p) => ({ ...p, language: p.language && language ? null : languages.some((l) => l.code === p.lastLanguage) ? p.lastLanguage : (languages[0]?.code ?? null) })),
      setDelay: (seconds) => setDelayValue(Math.round(Math.min(Math.max(seconds, -60), 60) * 100) / 100),
      setSize: (size) => save((p) => ({ ...p, size })),
      setStyle: (style) => save((p) => ({ ...p, style })),
    }),
    [subtitles.length, languages, language, option, data, url, isPending, delay, prefs.size, prefs.style, save]
  )
}
