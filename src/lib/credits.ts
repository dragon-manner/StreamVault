/**
 * Who the app's data, icons and fonts come from, and on what terms. One list
 * for the website's footer, the app's About sheet and docs/CREDITS.md.
 */
export interface Credit {
  name: string
  /** What it provides. */
  role: string
  /** The terms it is used under, where they ask for a credit. */
  license?: string
  url: string
}

export const CREDITS: Credit[] = [
  { name: 'TMDB', role: 'Titles, images and ratings', url: 'https://www.themoviedb.org' },
  { name: 'JustWatch', role: 'Where to watch (streaming availability, via TMDB)', url: 'https://www.justwatch.com' },
  { name: 'Jolpica', role: 'Formula 1 calendars and results', url: 'https://github.com/jolpica/jolpica-f1' },
  { name: 'OpenSubtitles', role: 'Subtitles', url: 'https://www.opensubtitles.com' },
  { name: 'Solar Icons', role: 'Icons, by 480 Design', license: 'CC BY 4.0', url: 'https://github.com/480-Design/Solar-Icon-Set' },
  { name: 'Remix Icon', role: 'The GitHub mark', license: 'Apache 2.0', url: 'https://remixicon.com' },
  { name: 'Poppins', role: 'Typeface, by Indian Type Foundry', license: 'SIL OFL 1.1', url: 'https://github.com/itfoundry/Poppins' },
]

/** TMDB's required notice. */
export const TMDB_NOTICE = 'This product uses the TMDB API but is not endorsed or certified by TMDB.'
