# StreamVault - Claude Code Context

This file is automatically read by Claude Code at the start of each session to maintain consistent development practices.

**📖 NEW USER? Read [CLAUDE_USAGE_GUIDE.md](./CLAUDE_USAGE_GUIDE.md) for a complete guide on using all the tools!**

## Tech Stack

### Frontend
- **Framework**: React 19 with Vite
- **Routing**: React Router v7
- **Styling**: Tailwind CSS 4.3 + Radix UI components
- **State Management**:
  - React Query (TanStack Query) for server state
  - React Context for global state (Favorites, Dislikes, Auth)
- **UI Components**: shadcn/ui (Radix UI primitives)
- **Animations**: Framer Motion
- **Testing**: [e2e](https://e2e.com/docs) for new E2E tests (`e2e/tests/`), legacy Playwright suite (`e2e/specs/`), Bun test (unit tests)
- **Auth**: Auth0 (@auth0/auth0-react)
- **Theme**: next-themes for dark mode

### Backend
- **Runtime**: Bun
- **Framework**: Express 5
- **Database**: Supabase (PostgreSQL)
- **API**: TMDB (The Movie Database)
- **Features**:
  - CineMatch recommendation engine
  - Trie-based search autocomplete
  - Favorites/Dislikes system
  - Continue watching tracking
  - Premium (Real-Debrid) server — admin + accounts the admin approves (+ everyone in the app during a free period)
  - Public release search for magnet-link downloads
  - Franchise pages — a film and series world in release order
  - F1 archive — every season's race weekends, each session to watch (Premium) or download
  - Admin dashboard

### Infrastructure
- **Containerization**: Docker + Docker Compose
- **Orchestration**: Kubernetes (k8s/)
- **Deployment**: Vercel (frontend), Netlify backup
- **CI/CD**: GitHub Actions
- **Security**: Helmet, CORS, rate limiting, HTTPS enforcement

## Project Structure

```
src/
├── auth/                 # Auth0 provider, login/signup pages, mock Auth0 for E2E
├── components/
│   ├── admin/            # Admin login modal, admin-mode badge, Premium status card
│   ├── downloads/        # Download sheet (magnet links + subtitles)
│   ├── layout/           # Header, Footer, MobileNav, account menu, error boundary
│   ├── media/            # Cards, grid, rating, hover preview
│   ├── modals/           # Title detail (+ movie-detail/ parts), quick view, disclaimer
│   ├── onboarding/       # CineMatch first-run onboarding
│   ├── player/           # Premium player: video, controls, seek preview, loading
│   ├── sections/         # Home page rows (hero, continue watching, recommendations)
│   ├── shared/           # Small cross-page pieces (platform selector, SEO copy)
│   └── ui/               # shadcn/ui primitives (DO NOT modify unless necessary)
├── context/              # React Context providers (Favorites, Dislikes)
├── data/                 # Static curated data (Author's Choice lists)
├── hooks/                # Custom React hooks (useIsMobile, useMedia, ...)
├── lib/                  # API clients, utilities, playback helpers (+ *.test.ts)
├── pages/                # Route pages (admin/ for the dashboard)
├── seo/                  # SEO meta tags, JSON-LD
└── main.tsx              # App entry point

backend/
├── src/
│   ├── admin/            # Admin auth (TOTP/JWT), middleware, routes
│   ├── cinematch/        # Recommendation engine (candidates → filter → rank → mix)
│   ├── cybersecurity/    # Helmet, CORS, HTTPS, all rate limiters
│   ├── lib/              # Supabase, TMDB, Real-Debrid/Torrentio clients, logger
│   ├── middleware/       # Auth0 JWT check
│   ├── routes/           # REST API routes
│   ├── services/         # Cache (Redis + local), TMDB limiter
│   └── types/
├── ml-pipeline/          # Python embedding training/upload for CineMatch
├── scripts/              # One-off admin scripts (TOTP setup)
└── supabase/             # Schema migration + verify script

e2e/                      # Playwright E2E (specs/, fixtures/, pages/)
infrastructure/           # docker/, k8s/ (kustomize + ArgoCD), nginx/
audit/                    # Promptfoo AI red-team audit (reports/ is gitignored)
scripts/                  # Repo scripts (gen-csp.ts)
docs/                     # CLAUDE.md, usage guide, security, testing, setup
```

## Coding Conventions

### TypeScript
- **Strict mode**: Enabled
- **Type safety**: Never use `any` - use `unknown` or proper types
- **Imports**: Use absolute imports when possible
- **Interfaces**: Prefer interfaces over types for object shapes

### React
- **Components**: Functional components with hooks only
- **Props**: Destructure props in function signature
- **State**: Use React Query for server state, Context for global client state
- **Effects**: Minimize useEffect usage - prefer React Query or event handlers
- **Keys**: Always provide meaningful keys for lists
- **Exports**: Use named exports, not default exports (except for pages)

### Styling
- **Tailwind**: Use Tailwind utility classes first
- **Custom CSS**: Only when Tailwind can't achieve the design
- **Responsive**: Mobile-first approach (sm, md, lg, xl breakpoints)
- **Theme**: Use CSS variables from Tailwind config for colors
- **shadcn/ui**: Don't modify ui/ components - compose with them instead

### File Naming
- **Components**: PascalCase (e.g., `HeroCarousel.tsx`)
- **Hooks**: camelCase with "use" prefix (e.g., `useFavorites.ts`)
- **Utils**: camelCase (e.g., `searchAlgorithm.ts`)
- **Types**: PascalCase (e.g., `Movie`, `MediaItem`)

### API Routes (Backend)
- **Pattern**: RESTful routes in `/routes`
- **Validation**: Validate all inputs
- **Error handling**: Use try-catch and return proper HTTP status codes
- **Auth**: Use `requireAdminAuth` middleware for protected routes
- **Rate limiting**: Already configured globally

## Commands

### Development
```bash
npm run dev              # Start frontend + backend concurrently
npm run dev:frontend     # Vite dev server only
npm run dev:backend      # Bun backend only
```

### Build
```bash
npm run build           # Production build
npm run build:dev       # Development build
```

### Testing
```bash
npm test                # Run frontend unit tests
npm run test:backend    # Run backend tests
npm run test:e2e        # e2e framework — e2e/tests/*.e2e.ts, desktop + mobile (see e2e/README.md)
npm run test:e2e:smoke  # smoke-tagged e2e tests, desktop
npm run e2e             # Playwright E2E (legacy suite) — desktop + mobile Chromium
npm run e2e:smoke       # @smoke tests only (~20s)
npm run e2e:all-browsers # + Firefox / WebKit
npm run e2e:ui          # Playwright UI mode (interactive)
```

### Linting
```bash
npm run lint            # ESLint check (automatically runs on file save)
```

## Important Rules

### Security
1. **Never commit secrets** - Use `.env.local` (already in .gitignore)
2. **Input validation** - Always validate user input on backend
3. **Rate limiting** - Already configured, don't disable
4. **CORS** - Configured for specific origins only
5. **HTTPS** - Enforced in production

### Testing
1. **E2E tests** - Write NEW E2E tests with the e2e framework (`import { test } from './fixtures'`, `import { expect } from 'e2e'`), one `*.e2e.ts` per journey in `e2e/tests/` (conventions in `e2e/README.md`). Keep them deterministic (no `agent` steps) unless a model is configured. The Playwright specs in `e2e/specs/` still run; port one to `e2e/tests/` when you touch it
2. **Selectors** - Roles and accessible names first; `data-testid` only where there's no accessible handle
3. **Hermetic** - E2E runs the prod build against `MockApi` (`e2e/fixtures/mock-api.ts`); a new backend endpoint the app calls needs a mock handler or the test fails
4. **No flakes** - No sleeps; fix a test that's flaky on retry rather than skipping it

### Performance
1. **Code splitting** - Use dynamic imports for heavy components
2. **Image optimization** - Use WebP with fallbacks
3. **Lazy loading** - Lazy load below-the-fold content
4. **React Query caching** - Configured with staleTime/cacheTime

### Dependencies
1. **Lock file** - Frontend (root): keep `package-lock.json` (npm — CI and the Docker image install with it) and `bun.lock` in sync. Backend: `backend/bun.lock` is the only lockfile (Dependabot updates it through the `bun` ecosystem). CI pins Bun in `ci.yml` (`BUN_VERSION`) to the same 1.4 line as the backend image; write lockfiles with that version or older, since a newer Bun can write a format CI can't read
2. **Overrides** - Security overrides are in package.json
3. **Updates** - Check for security updates regularly

## Environment Variables

### Frontend (.env.local)
```env
VITE_AUTH0_DOMAIN=           # Auth0 domain
VITE_AUTH0_CLIENT_ID=        # Auth0 client ID
VITE_AUTH0_AUDIENCE=         # Auth0 API audience
VITE_API_URL=                # Backend API URL
VITE_TMDB_IMAGE_BASE_URL=    # TMDB image CDN
VITE_MOCK_AUTH=              # Mock auth for testing
```

### Backend (backend/.env)
```env
SUPABASE_URL=               # Supabase project URL
SUPABASE_ANON_KEY=          # Supabase anon key
TMDB_API_KEY=               # TMDB API key
AUTH0_DOMAIN=               # Auth0 domain
AUTH0_AUDIENCE=             # Auth0 audience
AUTH0_CLIENT_ID=            # optional, default: the released apps' client (whose ID tokens /me/session/restore takes)
RESEND_API_KEY=             # Resend key: "you have Premium" emails (lib/premiumEmail); unset = none sent
MAIL_FROM=                  # optional, default "StreamVault <premium@stream-vault.site>" (domain verified in Resend)
MAIL_REPLY_TO=              # optional
DEBRID_AHEAD_LINKS_PER_MINUTE= # optional, default 6: Real-Debrid links got ready ahead of Play stop past this many a minute
DEBRID_LINKS_PER_MINUTE=    # optional, default 30: new Real-Debrid links asked for a minute to begin with (it learns from refusals)
LOCAL_CACHE_MB=             # optional, default 24: large answers kept in the backend's memory (as JSON)
READY_ANSWERS_MB=           # optional, default 32: finished public answers kept compressed in memory
PREMIUM_PRELOAD=            # optional: off = don't get popular films ready ahead (on = do it outside production too)
```

### MCP Servers (.env.local - optional)
```env
GITHUB_PERSONAL_ACCESS_TOKEN=  # For GitHub MCP server
```

## MCP Servers Configured

This project has the following MCP servers in `.mcp.json`:

1. **context7** - Latest docs for React, Vite, Tailwind, Supabase, Auth0
2. **github** - PR/issue management (requires GITHUB_PERSONAL_ACCESS_TOKEN)
3. **playwright** - Browser automation for E2E debugging
4. **serena** - Advanced code navigation (requires: `pip install uv`)

## Development Hooks

### Auto-fix on Save
- **ESLint** automatically fixes code style issues when files are edited/written
- Runs via PostToolUse hooks in `.claude/settings.local.json`

## Common Patterns

### Fetching Data
```tsx
// Use React Query
const { data, isLoading, error } = useQuery({
  queryKey: ['movies', category],
  queryFn: () => fetchMovies(category)
})
```

### Adding to Favorites
```tsx
// Use Favorites Context
const { addFavorite, removeFavorite, isFavorite } = useFavorites()
```

### Premium (Real-Debrid) is invite-only
`/debrid/*` sits behind `requirePremiumAccess`
(`backend/src/middleware/premiumAccess.ts`): the admin's TOTP token always
passes; an Auth0 account passes when the admin set its `premiumAccess` to
`granted` in the dashboard's Users panel, it isn't suspended, and Premium
isn't paused site-wide (`AppSetting` 'premium'). The rule is
`decidePremium` in `backend/src/lib/userAccess.ts`. `/debrid/status` and
torrent deletion stay `requireAdminAuth`. Suspension (`User.suspendedAt`)
also refuses favorites, dislikes, continue watching and recommendations.
An approved account's Premium plays **in the app only**: the app marks
every signed-in backend call with `X-StreamVault-Client: app/<version>`
(only those: on anonymous calls the custom header would cost a CORS preflight each)
(`app/src/native/clientHeader.ts`, checked by `backend/src/lib/clientKind.ts`),
and `decidePremium` answers `app-only` to the website (the admin plays
anywhere). It's a soft line — a header — not a lock. App builds older than
`PREMIUM_MIN_APP_VERSION` (default 1.0.21, `isOutdatedApp` in `lib/clientKind.ts`)
get `update-required` instead, so an old release can't skip newer gates; raise it
when a release adds a gate that matters. Accounts ask for access
from the app's Premium screen (`/me/access-request`; starring the repo is
optional and checked with GitHub by `lib/githubStars.ts`; there is no
payment or donation of any kind — the UPI/QR flow was removed); the admin approves or deletes requests in the
dashboard (`/admin/access-requests`, kept as `AppSetting`
'access-request:<user id>' rows, no migration). The app has its own admin
dashboard at `/admin` (My Space → Admin).
In the UI, Premium is always the last server; `usePremiumAccess()` asks
`GET /me/access` and `PremiumPane` shows the player or a notice saying why
not. Premium *downloads* (saving the Real-Debrid file: offline download,
Download, Open in another player) are **off for every account** — approved
accounts stream only — until the admin allows them per account in the Users
panel (`debridDownloads` on `/me/access` and `PATCH /admin/users/:id`, stored
as `AppSetting` 'debrid-downloads-allowed' → `{ allowedFor: [ids] }`, no
migration; an unreadable setting means off). The admin always may. The
backend refuses `POST /debrid/play` with `purpose: 'download'` for anyone
else; the rest is UI (the stream is the same link), so released desktop
builds have no devtools, refuse remote-debugging switches and ship Electron
fuses (no run-as-node / inspector). The Download sheet's magnet links
come from the public `GET /releases`, which never touches the Real-Debrid
account (and isn't affected by that switch). In E2E, `adminTest` (e2e
framework) or `test.use({ admin: true })` (Playwright) holds an admin
session; set `mockApi.state.users` / `premiumPausedForAll` / `accessRequests` to test
accounts, and `mockApi.state.asApp = true` to play an approved account's Premium
(as the app would).

A failed check is never a "no" (2026-12-27: an account whose saved sign-in had
ended got "Loading…" for good in the app, while a guest beside it played).
`lib/premiumAccess` (tested) tells three things apart: what `/me/access` says,
`sign-in-over` (Auth0 won't renew it: `invalid_grant`, `missing_refresh_token`,
a 401 twice) and `check-failed` (asked again every 20 s). `usePremiumAccess`'s
query always answers rather than throw, or every screen that waits for
`loading` starts over with each retry. During the free period both play as a
guest does, and `requirePremiumAccess` lets a token it can't verify pass as a
guest; in the app, an account doesn't wait for its answer either. A database
that doesn't answer leaves an account its last known access. With none known,
`/me/access` marks its "no" with `unsure` (a mark, not an error: apps before
4.0 start the player over on one) and `/debrid/*` answers 503
(`premium_check_failed`).

### Signing in is once
Auth0 ends every saved sign-in after a while, and the account then sat on the
device with nothing of it working. **The user doesn't want people asked to
sign in again** (2026-12-28), so StreamVault has a token of its own for a
signed-in device: `POST /me/session` (backend `lib/accountSession.ts`: HS256,
a key made from `ADMIN_JWT_SECRET`, a year from the last use), kept in
`localStorage['sv:account-session']` by `src/lib/accountSession.ts` and
renewed once a day. `KeepSignedIn` sits right inside Auth0's provider, on the
site and in the app, and wraps `getAccessTokenSilently`: Auth0's token as long
as it gives one, then ours, so nothing below it knows the difference. A device
whose sign-in ended before it had one trades the ID token Auth0 left on it
(`POST /me/session/restore`, `lib/auth0IdToken.ts`: signed by Auth0 for this
app, at most 90 days ago). `middleware/auth.ts` takes either kind. Ours opens
that one account and nothing of the admin's; suspending the account
(the dashboard's Users panel) refuses it, and a new `ADMIN_JWT_SECRET` ends
all of them. Blocking someone in Auth0's own dashboard isn't enough: a device
that goes by our token doesn't ask Auth0 any more. "Sign in again" is left as
the last resort (My Space, Premium), never on Home. In E2E,
`user-access.e2e.ts` covers it.

### Premium free for everyone (the admin's free period)
For as many days as the admin picks (1–90), anyone in the app plays Premium —
no sign-in, no approval: the dashboard's "Premium free for everyone" card
(website `PremiumPromoCard`, app `FreePremiumSection`) calls
`PUT /admin/settings/premium-promo` with `{ days }` (from now; a running
period keeps its start) or `{ stop: true }`. Stored as `AppSetting`
'premium-promo' → `{ startedAt, endsAt }` (no migration, `lib/premiumPromo.ts`),
it ends by itself at `endsAt`: approved accounts keep Premium, everyone else is
back to invite-only. `decidePremium` takes `promo`: a guest or an unapproved
account passes, still app-only and held to `PREMIUM_MIN_APP_VERSION`; paused or
suspended accounts stay out, and "paused for everyone" outranks it. A guest
has no token, so `requirePremiumAccess` answers a website guest (no app header)
at once and looks the settings up only for the app's; the app marks a guest's
`/debrid/` calls with the header too (`isPremiumCall` in `clientHeader.ts`).
Public `GET /premium/promo` feeds `usePremiumPromo` (`src/lib/premiumPromo.ts`):
`usePremiumAccess` unlocks Premium for guests only when `isRunningInApp()`
(`markRunningInApp` in `app/src/main.tsx`), the website's `PremiumPane` says
"Premium is free in the app until …", and the app shows `PromoNotice` once per
period (`localStorage['sv-premium-promo-seen']` = `startedAt`). Guests stream
only (no Premium downloads). Members are emailed with
`backend/scripts/send-promo-email.ts` (plain text, `lib/promoEmail.ts`; dry
run by default, `--send --log <file>` never mails anyone twice). E2E:
`mockApi.state.premiumPromo`, `e2e/tests/premium-free-for-all.e2e.ts`.

### The free servers: Sol on the site, Earth in the app
The website lists eight embeds (`STREAM_PROVIDER_LIST`, first = default) and
every title starts on the first, anime too: Sol (Vidy, `vidy`, www.vidy.st),
since 2026-12-30 (`src/lib/startingServer.ts`). A film that doesn't start gets
a one-tap "Try Sirius". Altair (Beamcube, `beamcube`, embed.beamcube.top) led
for two days and is last now: Cloudflare shut its video hosts (`curl -I
https://v.starlantern.top/` answers 403 while that lasts) though its check still
says it has everything, so a title saved on it starts on Sol. The app has Earth,
which is Beamcube too, and Premium only (`app/src/lib/servers.ts`; the user had
Sirius taken out).

Sol posts its watch history every second whether or not there's a film, so
`playbackWatcher('vidy')` counts only a time past 0. It takes no commands: where
to start goes in its address (`progress=<sec>`), and when nobody knows an
episode's length beforehand, the frame is opened again once the player says it.

`src/hooks/useEmbedPlayback.ts` runs an embed for both: where it starts
(`placeToResume`), whether the film really moves (`ready` and `play` prove
nothing, only a `time` that goes on), stalls, and the place. In the app the
place goes to Premium's key as well (`titleResumeKey`), so switching servers
goes on at the same second either way. Beamcube's player ignores a remote's OK
and shows nothing when told to skip, so the app keeps the keys
(`app/src/lib/useEarthKeys.ts`: OK/Space/K pause, ← → 10 s a press, one seek
once they stop) and shows the time itself. On a TV the frame never gets the
focus. Anime plays in cinesrc.st's player *inside* Beamcube's page: its time
comes through, commands don't, so `sendBeamcubeCommand` posts them to that
inner frame too. Beamcube turns away headless Chrome and rate-limits several
streams at once: test it lightly.

### Premium starts instantly in the app
On a title page, Premium gets the release ready on Real-Debrid
(`lib/premiumWarm`, `POST /debrid/warm`). In the app, once that answer is
in, `lib/premiumPreroll` also loads the film's start, so Play starts from
memory. It opens the file through the app's relay with `preroll: true`, and
the relay (`rdStream.cjs` / `RdStreamServer.java`) then loads only ~30 s
ahead. A hidden element reads the file there the way the player will (the
start, the index, the resume point). For Dolby/DTS audio, the app's
conversion is started and its first seconds are kept (`ConvertedPrefetch`).
`DebridVideo` takes all of it over: `peekPreroll` while rendering, then
`claimPreroll` in an effect, which calls the relay's `play` to lift the
cap. One title at a time, 8 min. It's skipped on Data Saver and on
cellular. App only: Chromium doesn't share what one element loaded
with another for Real-Debrid links (measured 2026-11-28), so on the website
it would load the file twice.

A cold start doesn't wait for Real-Debrid's media info either (it takes
~2 s for every file). In the app (`LocalStreamProvider.canConfigure`: Linux
and Windows, and Android since 2026-11-29 — `SvNative.rdConfigure`,
`RdStreamServer.configure`; `lib/premiumMedia`), `/debrid/play` and `/warm` are asked with
`mediaWait: 0`: the backend answers as soon as the link is ready, marked
`mediaPending`, and keeps fetching the media info for
`GET /debrid/media/:downloadId`. The app opens the file through its relay at
once and reads the codecs and audio tracks from the file's header
(`lib/mediaHeader`: Matroska/MP4, tracks in file order, ids like
Real-Debrid's "eng1"), racing the backend's answer. Then it tells the relay
which track to convert (`configure`). When Play comes before the preload is
set up, `settlePendingPlayback` joins it, or sets one up for the player
(`forPlayer`). The relay also loads the file's last 2 MB on open (the index
the <video> and ffmpeg read), and converts from the very start of an MKV
with `-seekable 0`, so ffmpeg doesn't jump to the end first. The release
search stops waiting for apibay once Torrentio has answered with cached
releases. Measured cold on 2026-11-28 with a local backend and real
Real-Debrid, from search to the first playable bytes: 2.7–4.3 s. That
removes the media-info wait (~2 s), the apibay wait (0.5–2.5 s) and
ffmpeg's jump to the index (~1.2 s). Production adds Render's round trips
(0.25–0.8 s each, from India). The user had seen 7–8 s there.

### Real-Debrid's links run out
One account makes the download links for everybody, and when it has made too
many Real-Debrid refuses every new one (`fair_usage_limit`, code 36, on
`/unrestrict/link` only) for about a minute: 12 films in a row on production,
2026-12-30. What sets it off isn't documented; refused calls count too. So
`backend/src/lib/debridLinks.ts` looks after them: a link made is used again
for 24 h (they work for 7 days; `GET /downloads` brings them back after a
restart), and up to 5 days old while new ones are refused. New ones are asked
for evenly (14 films one by one were fine, 21 three at a time weren't), at a pace
that's found out as it goes: 30 a minute to begin with, 1.5 more every minute
without a refusal (60 at most), 60% of it after one (12 at least). During a
block one call every 5 s sees whether it's over, and plays wait in line, 85 s in
all (the proxy gives up at 100). Title pages' warm-ups get a link only while
fewer than 6 were asked for in the last minute (`DEBRID_AHEAD_LINKS_PER_MINUTE`)
and not for 10 min after a refusal; otherwise Play asks for it. Never ask
`/unrestrict/link` around it. Render's log says "Real-Debrid refuses new links"
with how many were asked for in the minute before.

"Busy" is a 503 with `code: 'debrid_busy'`, never `debrid_unavailable`: at that
one every released player stops for good, at anything else it goes on to the next
release, which waits in line in its turn (checked in the app, 2026-12-30).

### A crowd on Premium
Everybody shares one Real-Debrid account: 250 calls a minute in all, refused
ones included. Before 2026-12-30 a crowd got nothing at all: 2,000 simulated
viewers in half a minute were 4,582 calls, 4,358 refused, and 6% of films
started. `backend/src/lib/debridPace.ts` gives every call its turn (200 a minute
and 40 at once), a film half way before one just beginning, media info last;
work ahead of Play only begins while there's plenty left. `openRelease` in
`lib/debrid` opens a release once for everybody who wants it, and what's found
out is kept: its files and media info 24 h, "not in Real-Debrid's cache after
all" 15 min, "refused" (code 35) 6 h, and release lists drop or untag those. A
film already open costs nothing: 2,000 on the same one all start, with 9 calls.
A new one costs five, so about 40 new films a minute is the ceiling. Finished
release lists are kept 12 h and renewed behind the viewer's back after 45 min
(`searchMediaReleases`); what the indexers sent, 10-20 times larger, 15 min.

The rest of the backend, one process, is kept light the same way.
`middleware/readyAnswers` makes a public GET answer once, compressed, for
everybody: only for routes that say the same to all, and only what is `public`
with an age. `services/cache/localStore` has a fixed room for large values (1,650
titles used to take 900 MB, now ~360). `lib/databaseFetch` answers for the
database while Supabase has it shut off (402), asking it every 30 s.

### Popular films are preloaded
The backend gets the films on the home screens' first rows (trending, India's
Netflix Top 10, popular, Hindi hits) ready before anyone opens them
(`backend/src/lib/popularPreload.ts`, 20 s after the server starts, then every
2 h; production only, `PREMIUM_PRELOAD=off`/`on` overrides). The release search
of 40 films stays in the cache (`searchMediaReleases` with `renew`; a cold
one took 0.4-4 s, 2026-12-27), and the releases the app would play first of the
top 20 wait in the Real-Debrid account (`holdRelease`), then their links too, a
few a minute, so Play asks Real-Debrid nothing. It adds nothing Real-Debrid doesn't already have, never a cinema
recording, and stops for the round when Real-Debrid is busy or refuses the
account. Each torrent it adds gets an `AppSetting` row at once
('premium-preload:<torrent id>', no migration) and is removed after its film's
3 days off the lists, when every list answered; a torrent that was in the
account before has no row, so it's never removed. While those rows can't be
read (the database is off) it adds nothing, but still holds what viewers have
brought into the account. `lib/preloadPick.ts` mirrors the
player's ranking and search words: change `rankReleasesForPlayback` or
`premiumQueryTitle` and `src/lib/preloadPick.test.ts` fails until both agree.

### Premium for series: the episode's copy
What a series' episode plays from (2026-12-20, measured on live searches):
the backend drops packs of extras and matched files that are extras
(`isExtrasRelease` — "Breaking Bad Season 3 S03 Extras" matched S03E05 and
would have played a featurette), and keeps up to three H.264 1080p encodes
in every list (`isLightAvc`, `selectBalancedReleases`: a popular title's
1080p tier was all x265 and 30 GB remuxes, so a device without HEVC played a
remux). For an English viewer, a release named in another script
("Во все тяжкие / Breaking Bad … LostFilm") ranks after the English ones even
when Torrentio tags English too — its default track is the dub
(`FOREIGN_TITLE_RE`, backend and client). And the next episode continues
from the release the last one really played from (`lib/lastRelease`, by
IMDb id, remembered on the first frame): at the same quality the same season
pack goes first (already in the account: instant, same picture and audio),
then the same group's copy (`continuityRank` in `rankReleasesForPlayback`,
used by the warm-up and the player alike through `planPlayback`).

### Premium on Android: StreamVault's player, Android's on a TV
Phones, tablets and computers play Premium in StreamVault's own player
(`DebridVideo`, with its settings, subtitles and release picker). **The user
wants that player there** (2026-11-29: Android's own player on phones was
rejected — "that one is for Android TV only"). Only the TV app registers
`lib/nativePlayer` (`app/src/native/nativePlayer.ts`, `isTv`), which plays
in ExoPlayer (`PlayerActivity.java`, from `components/player/NativePlayback`),
reading through the app's relay first, with Media3's FFmpeg audio decoder
(`org.jellyfin.media3:media3-ffmpeg-decoder`, AC-3/E-AC-3/TrueHD/DTS, so
Media3 stays on 1.9.x to match it). On the TV the title page's preload opens
the file for it, answers come with `mediaWait: 0`, and `SvNative.device`'s
HEVC/AV1 decoders feed `detectBrowserVideoSupport`.

The converted stream (`ConvertedFeed`, Dolby/DTS files in the app) is sized
in bytes as well as seconds: Chrome refuses Media Source data past ~150 MB of
video (measured: a 20 Mbit/s film refused at 155 MB, 64 s in; less on a
low-end phone), and the feed used to load 90 s ahead and give up after three
refusals — the player then fell to Real-Debrid's conversion ("converting
this file for your browser", minutes). Now ≤64 MB ahead and ≤24 MB behind
(dropped as the film plays), and a refusal lowers the cap and waits for the
film to play some — the same bytes appended again, never skipped (a skip
leaves a hole the film stops at). Tested with the real module in headless
Chrome at 4×: old gave up at 65.8 s, new played all 100 s. And a playhead
that sits 2 s with the film loaded right by it is moved on
(`streamRecovery.unstickTarget`: a hole in a Media Source stream stepped
over, a decoder stuck on a frame nudged 0.1 s), up to 3 times, before the
8 s reconnect.

For StreamVault's player on Android: the relay (`RdStreamServer`) loads the
start and last 2 MB on open (`warm`), passes a chunk on to the player as its
bytes arrive (every 32 KB, not once the whole MB is in: measured on the
emulator against an 8 Mbit/s stand-in, first frame 4.6–4.8 s → 3.7–4.2 s;
the desktop relay still serves whole chunks), its memory budget comes from the real
heap (the app asks for a large heap, ≤160 MB), and a film stuck 8 s with
under a second more of it arriving is reconnected at the same spot
(`STUCK_RELOAD_MS`: the user used to jump ahead by hand). Release choice and
`playsWithoutRdTranscode` know when the app's audio conversion can't carry
HEVC (Media Source without HEVC — some Android web views play HEVC from a
file only): a Dolby/DTS HEVC file then needs Real-Debrid's conversion of the
whole film (minutes on the user's tablet), so such releases are passed over.

### Continue Watching
One store for the site and the app: `src/lib/watching.ts` (the app's
`app/src/lib/watching.ts` adds its Library). A place is written on the device
first and sent to the account after; what the account hasn't taken waits on the
device and is sent at the next read, so a backend that's down or a sign-in that
ran out loses nothing. While something plays, `hooks/useWatchProgress` saves at
30 s, every minute, and on every way out (Back, a closed tab, another app, the
next episode). The place is the player's own when it reports one
(`lib/playerReport`: PLAYER_EVENT / MEDIA_DATA messages); otherwise the time it
has been open on top of where they were (`lib/watchClock`), capped at 90% so a
guess never finishes anything. The site's row (`useContinueWatching('site')`)
goes on from a finished episode to the next one that has aired; the app's lists
the unfinished only. A title's page opens on the episode and server it was left
on, and its Play button says "Resume S2 · E3" (`useResumePoint`). The backend
never caches the list (`no-store`), and `lib/updateOrInsert` lets two saves of
one title land at once.

### Trailers and the hover preview
Resting the mouse on a card for `QUICK_VIEW_HOVER_DELAY_MS` (4 s: the user found
1 s too eager) opens `QuickViewModal`: the title's YouTube trailer from 25 s in,
muted, over its artwork (`TrailerGlimpse`). Never the film itself. Titles have a
Trailer button (`TrailerDialog`). `lib/trailer.ts` picks the video, for the app
too. The frame is youtube-nocookie.com, listed in `scripts/gen-csp.ts`.

### Franchises
`/franchises` and `/franchise/:slug`: worlds like Batman or the YRF Spy
Universe, everything in them in release order. TMDB only knows film series
("collections"), so `backend/src/data/franchises.ts` lists each world's
collections (new films arrive by themselves) plus the films and series outside
them; add a world there and nothing else changes. `lib/franchise.ts` builds the
page from TMDB (kept a day). A title says "Part of …" when it's in one. Ratings
on cards and episodes are TMDB's; there is no IMDb source. An episode shows one
from 3 votes up.

### F1 archive
`/f1` on the website (`src/pages/F1*.tsx`) and in the app
(`app/src/screens/F1*.tsx`): a season's race weekends → a weekend's sessions
(Practice 1–3, Sprint Qualifying, Sprint, Qualifying, Race) → watch or
download. The public backend `GET /f1/seasons/:year` takes calendars, session
times and winners from Jolpica (Ergast's successor, keyless);
`GET /f1/seasons/:year/races/:round/releases` asks Knaben (`api.knaben.org`,
an index of public trackers) and apibay by the Grand Prix's names and round —
Knaben finds the most-shared uploads, named like a TV series
(`Formula.1.2026x19.Mexico.Race.SkyF1HD.1080p`), which apibay's whole-word
search misses — and `lib/f1Names.ts` reads each release name: which race,
which sessions (a "Qualifying + Race" torrent or a ~77 GB SkyUHD weekend pack
holds several — `pack`), dropping shows, highlights, games and
foreign-commentary broadcasts. Torrentio can't help (races have no IMDb id).
Watching is ordinary Premium with the same rules (`PremiumPane` with a
`releaseSource`, `src/lib/f1.ts f1ReleaseSource`): `/debrid/play` gets
`session`, and `pickPlaybackFile` takes that session's file out of a pack; a
pack is never the download fallback, and releases nobody seeds are still
probed for Real-Debrid's cache. Downloads are the Download sheet's magnet
links, open to everyone. Winners stay hidden until the viewer turns results
on (`useF1ShowResults`). E2E mock data: `F1_RACES` / `f1Releases` in
`e2e/fixtures/data.ts`.

### Android TV
The Android APK is also the TV app (`app/src/tv/`, see `app/README.md`):
leanback launcher + banner, `MainActivity.isTv` → `isTv` in
`app/src/native/platform.ts` (settled by `detectTv()` before the first render,
so read it inside functions), a 1280-px layout fitted to the screen, remote
navigation (`tvRemote.ts`; `[data-tv-autofocus]` marks a screen's first
control, `data-tv-initial` the Premium player's). It moves like a TV app: a
row slides so the focused card stays at its start, a row brought up or down
lands under the top bar with its title showing, ↓ into a row lands on its
start, a single press glides and a held one jumps, only what lies that way is
measured (along a row, only the row). Glides are the browser's own smooth
scroll, which the compositor runs (a glide stepped by script each frame
stuttered on a real TV; the focused card's big shadow went for the same
reason). Only OK clicks (`SvNative.navSound` → `NavSounds.java`, played even
with system sounds off): a tick on every move was too much sound (the user,
2026-12-05). On a TV, backdrops stop at TMDB's w1280 (the 1920w `original` is
often 4K — seconds to decode on a TV box) and the Home hero stops rotating
once scrolled past. The TV's Premium player (`PlayerActivity`) has
StreamVault's own remote-first controls, not ExoPlayer's: ← → add 10 s a press
(held: 30 s, then 60 s), shown Netflix-style in a badge on that side of the
film without bringing up the controls, and seek once when the presses stop;
↓ brings play/pause, Episodes, Next episode (`hasNext`), Audio, Subtitles
(the file's tracks + the app's), Quality (the other releases: 4K, 1080p...)
and Settings (speed, brightness, picture size, subtitle size/style, skip
intros automatically, playback info), ↑ the time bar (`SeekBarView`); Back
closes a menu, the controls, then the player. The button row scrolls with
focus rather than run off a small screen. Netflix's features as in the page
player: Skip Intro/Recap (OK takes it), the next episode counted down as the
credits start (only credits in the file's last quarter count), "Are you still
watching?" after three episodes ran on by themselves, and the paused film's
"You're watching" after 12 s. `NativePlayback` passes the releases, the
season's episodes (`episodeList`, as data — the page player's `episodes` is
UI), the skip times and the overview; a Quality or Episodes pick comes back
in the result (`switchTo`, `playSeason`/`playEpisode`) and the page starts
it, the new release where the film was. Brightness: dimmer is a black layer
over the picture; brighter (to 150%) is a gamma LUT on the GPU
(media3-effect), which needs the player rebuilt with an effects pipeline at
the first step past 100% — so only for a copy ≤1080p and not HDR, and taken
back if playback fails within 15 s. The player is released in `done()`,
before the window's surface goes: detaching the surface from a playing
player with that pipeline timed out (`ExoTimeoutException`) and held Back up. Seeks land on a keyframe up to 4 s early
(`SeekParameters`) and play again after 1 s of buffer — on the emulator
through the relay, +10 s in 0.1–0.3 s. Through the relay, ExoPlayer keeps
only 15–40 s (≤48 MB): the relay holds minutes, and both on one small TV heap
didn't fit. **Crashes on a TV** ("Play takes me back to the TV's home screen",
Spider-Man, then Interstellar on 1.0.83): a 4K film needs the memory the page's
renderer holds, and by default the renderer counts as important even while the
player hides it, so Android ended the whole app, player included. While the
player is in front (only then — a phone plays Premium in the page),
`MainActivity.yieldRenderer` sets `RENDERER_PRIORITY_BOUND` waived when hidden,
so Android can end the renderer instead; it handles that end (Capacitor alone
let the app die): the
dead web view goes and the app is rebuilt when the viewer comes back. The
player's answer is kept natively with what it was for
(`SvNativePlugin.takeNativeResult`, the `context` the app's
`registerNativePlayer` adds from PlayerScreen's `setNativePlaybackContext`),
so the rebuilt page saves the progress and goes back to the title
(`useTvPlaybackRecovery`) — tested with `chrome://crash` behind the playing
player: back on the title, Continue Watching saved. On a TV the relay keeps
≤96 MB (a quarter of the heap) and, through it, ExoPlayer 15–40 s (≤48 MB);
the relay catches OutOfMemoryError (it used to kill the app from a loader
thread) and shrinks its budget. `Diagnostics.java` writes
down Java crashes, those events and Android's exit reason (11+); the TV shows
it once at start (`useTvCrashReport`), since a TV has no log to read. **TV-only builds**:
`gh workflow run app-release.yml -f tv_only=true` builds just the APK, tags
it `tv-v<version>` (pre-release), which only the TV app looks at
(`app/src/native/releases.ts`), so phones and computers get no prompt;
`stream-vault.site/tvapk` is the newest full release's APK. Sign-in goes through a phone:
`/tv-link` on the backend (codes live 10 min in the cache), `/activate` on the
site, the relay in `src/lib/appSignIn.ts`. `stream-vault.site/apk` (vercel.json)
redirects to the newest APK for Downloader. Force TV mode in a desktop browser
with `localStorage['sv-tv'] = '1'`.

Tablets use the same trick: the app's layouts switch at Tailwind's `lg`
(1024 CSS px), and many tablets are ~960 wide in landscape (1920x1200 at
density 2), so they got the phone layout stretched (header and tab bar took
half the height). `MainActivity.isTablet` (screen size LARGE+, not
`smallestScreenWidthDp`, which subtracts the bars: 568 on such a tablet) turns
on the wide viewport, and `app/src/native/tabletLayout.ts` lays a landscape
tablet out 1024 wide (scale ~0.94) and puts it back to device-width in
portrait, where the phone layout suits it. Checked on the emulator with
`adb shell wm size 1920x1200` + `wm density 320` (and `1200x1920`).

### Rate limits count viewers, not proxies
Render puts Cloudflare and its own load balancer in front of the backend, so
`req.ip` (`trust proxy: 1`) was a proxy's address and everyone shared a few
allowances of 300 requests per 15 minutes; when one ran out, title pages came
up without their details (2026-12-30). `realClientAddress`
(`backend/src/cybersecurity/clientAddress.ts`) sets `req.ip` from
CF-Connecting-IP, on Render only (`RENDER`), ahead of every limiter: a new
limiter just uses the default key. Cloudflare refuses a request that brings
that header itself. An address still isn't one viewer: the backend is reached
over IPv4 only, and India's mobile networks put hundreds of customers behind one
address (with 50 an address, about 60% of simulated title pages were refused).
So everyday limits are sized for a crowd, over short windows (1,500 requests a
minute; 100 plays in 5 min, films already open not counted), and only signing in
and codes stay strict. In the app, details that don't load are an error, asked
for again every 20 s (`app/src/lib/useTitle.ts`), never a kept answer.

### Protected Routes
Admin pages guard themselves rather than being wrapped in a route element —
the page needs to render the login modal in place when the token is missing or
has expired, which a redirecting wrapper cannot do.
```tsx
import { isAdminAuthenticated } from '@/lib/api'

const [isAdmin, setIsAdmin] = useState(isAdminAuthenticated())
if (!isAdmin) return <AdminLoginModal onSuccess={() => setIsAdmin(true)} />
```

### API Calls
`lib/api.ts` exports one named function per endpoint — there is no generic
`api` client object.
```tsx
import { fetchMediaDetails } from '@/lib/api'
const media = await fetchMediaDetails('movie', tmdbId)
```

## Troubleshooting

### E2E Tests Failing
- Playwright builds + serves the app itself (`dist-e2e/`, port 4173) — free the port if something else holds it
- Run one file: `npx e2e run smoke --target desktop` (e2e framework; `.e2e/results/<test>/trace.md` on failure, `.e2e/logs/app.log` for the server), or `npx playwright test premium-player --project=desktop` / `npm run e2e:ui` (Playwright)
- Open the trace of a failure: `npx playwright show-trace e2e/test-results/<test>/trace.zip`

### Backend Not Starting
- Check if Supabase is accessible
- Verify env vars in `backend/.env`
- Check port 4000 is not in use

### Build Errors
- Clear node_modules: `rm -rf node_modules && npm install`
- Clear Vite cache: `rm -rf node_modules/.vite`
- Check TypeScript errors: `npm run typecheck` (a bare `npx tsc --noEmit` checks nothing — the root tsconfig only references the app/node/backend projects)

## Git Workflow

1. Work on feature branches
2. Run tests before committing: `npm run test:e2e` and `npm run e2e`
3. Commit with a co-author trailer naming the Claude model that did the work, e.g. `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
4. Create PR with clear description
5. Wait for CI checks to pass

## Additional Notes

- **CineMatch**: Custom recommendation algorithm in `backend/src/cinematch/`.
  Measure before and after changing it: `cd backend && bun --env-file=../.env.local scripts/reco-eval.ts`
  runs the real pipeline for eight viewers with a coherent taste (sci-fi, Hindi films, anime, crime TV,
  horror, family animation, rom-com, a mixed household), each title held out once (leave-one-out):
  hit@20/@50 = held-out titles the engine would have shown, plus how much of the top 20 is in the
  viewer's languages and kind (films/series). 2026-12-06: hit@20 20/80 → 36/80, hit@50 26/80 → 47/80,
  off-kind picks 4 in 20 → 0, a Hindi-film viewer's non-Hindi picks 8 in 20 → 0. What did it: a title
  speaks for its most trusted source (`rrfFuse`), repetition of a genre the user loves isn't penalised,
  the two discovery picks sit at #16/#20 and stay next to the taste, `mediaTypePenalty` beside
  `languagePenalty`, a smaller vote prior for non-English titles, genre lists read in the viewer's own
  language (`discoveryLanguages`), and "Because you watched" rows keep to the seed's language and
  format (`fitsSeedRow`). 2026-12-20: hit@20 36 → 38/80, hit@50 44 → 45/80 (repeated) from TMDB's second
  page of recommendations for the three strongest seeds (`DEEP_SEEDS`): one taste cluster, like crime
  TV, is joined up on page 2 (Mindhunter, Ozark). The "mixed household" viewer stays at 0/10 — what
  it went on to watch is from a different taste than the rest of its history.
- **Surprise me** (app: 🎲 in the top bar / phone header → `SurpriseSheet`; backend
  `cinematch/mixer/surprise.ts`, `GET /recommendations/surprise` and `/guest/surprise`): a mood
  (`SURPRISE_MOODS`) and films/series narrow the viewer's own CineMatch ranking; when that leaves
  fewer than 14, TMDB lists for the mood in the viewer's languages are ranked for the same profile.
  Eight picks are drawn from the best 30, weighted to the top; the app shows one and keeps the rest
  for "Another".
- **Search**: Trie-based autocomplete for fast search
- **PWA**: Configured with vite-plugin-pwa
- **Security**: Regular security audits with npm audit
- **Deployment**: Auto-deploy on main branch push
