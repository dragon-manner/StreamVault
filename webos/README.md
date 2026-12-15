# StreamVault for LG webOS TV

The StreamVault TV app for LG TVs (webOS 22 and newer). It is the same app as
the Android TV one (`app/`, TV mode: remote navigation, big-screen layout),
built for webOS's browser and installed as a **hosted web app**: the IPK is a
tiny loader (`index.html`, `appinfo.json`, icons) that sends the TV to the
StreamVault TV build on an https address you serve it from. Updating the build
updates the TV — no reinstall.

| | |
|---|---|
| App id | `site.streamvault.webos` |
| Target | webOS 22 (Chromium 87) and newer — checked on a 2022 LG QNED (webOS 7.6) |
| Build | `WEBOS=1 vite build` in `app/` → `app/dist-webos/` |
| Package | `webos/` → `out/site.streamvault.webos_<version>_all.ipk` |

```
webos/
├── appinfo.json        webOS app manifest (id, title, icons, 1920x1080)
├── index.html          the loader: waits for the TV build's address to answer, then goes there
├── scripts/package.mjs fills the address into the loader and runs ares-package
└── assets/             icon.png, largeIcon.png
```

## Build the TV build

```bash
cd app
VITE_API_URL=https://<BACKEND> npm run build:webos      # → app/dist-webos/
```

Serve `app/dist-webos/` from any static host as a single-page app (every path
falls back to `index.html`; `vercel.json`-style rewrites, `try_files`, …). The
backend's CORS list has to accept that host's origin — it is the origin the TV
page runs as, so a backend that only lists the website's domains will refuse
it.

| Variable | Meaning |
|---|---|
| `VITE_API_URL` | The StreamVault backend the build talks to (the app's default is used when unset) |
| `WEBOS_FONT_SCALE` | Text size multiplier for the TV, default `1.25` (a TV is read from across the room; the layout itself is unchanged) |
| `VITE_MOCK_AUTH=true` | Signed-out stand-in for Auth0. **Testing only**: Auth0's SDK refuses a plain-`http` page, so a build served from your computer over `http://` needs it |

## Package and install

```bash
cd webos && npm install
WEBOS_APP_URL=https://<TV_BUILD_HOST>/ npm run package
```

`WEBOS_APP_URL` must be `https://…`; plain `http://` is accepted only for a
machine on your home network (`localhost`, `192.168.x.x`, `10.x.x.x`,
`172.16–31.x.x`), for trying a build served from your computer.

Install over **Developer Mode** (no store, no LG approval):

1. On the TV install **Developer Mode** from the LG Content Store, sign in with
   an LG developer account, and turn **Dev Mode Status** and **Key Server** on.
   Note the TV's IP address and the passphrase it shows.
2. On your computer (same network):
   ```bash
   npx ares-setup-device --add lgtv --info "{'host':'<TV_IP>','port':'9922','username':'prisoner'}"
   npx ares-novacom --device lgtv --getkey            # type the passphrase
   # if later commands say "Private key file or password does not exist":
   npx ares-setup-device --modify lgtv --info "{'privateKey':'lgtv_webos','passphrase':'<PASSPHRASE>'}"
   npx ares-device --device lgtv -i                   # prints the TV's model and firmware: it works
   npx ares-install --device lgtv out/site.streamvault.webos_0.1.0_all.ipk
   npx ares-launch  --device lgtv site.streamvault.webos
   ```
3. Developer Mode apps expire after 50 hours unless **Extend** is pressed in
   the Developer Mode app (or the session renewed); reinstall if it lapses.

## Debugging

```bash
npx ares-inspect --device lgtv site.streamvault.webos   # prints http://localhost:<port>
```

Open that address in Chrome for the TV page's devtools (console, network,
elements). It is also a plain DevTools-protocol endpoint (`/json` lists the
page), so a script can drive the page: evaluate code, send key events, take
screenshots. Two things to know:

- `ares-launch` on an app that is already running only brings it to the front.
  After a new build, reload the page from devtools (with the cache ignored).
- A DevTools screenshot does not include the TV's video layer, so a playing
  video shows as black in it. Check video on the TV's screen.

## What the TV build does differently

Chromium 87 lacks several things the app's CSS and JS rely on. `vite.config.ts`
(`WEBOS=1`) and `app/src/native/polyfills.ts` bridge them, for this build only:

- **`@layer`** (Chromium 99) — Tailwind 4's whole stylesheet lives in layers, and
  a browser that doesn't know `@layer` drops them: the layers are flattened.
- **`oklch()`, `oklab()`, gradient colour spaces** (111) — turned into plain colours.
- **`:is()` / `:where()`** (88) — spelled out as plain selectors; a rule using
  either is otherwise dropped whole (the TV's focus ring included).
- **`translate`, `scale`, `rotate` properties** (104) — Tailwind 4 writes its
  `translate-*` / `scale-*` / `rotate-*` utilities this way; they become one
  `transform`.
- **`aspect-ratio`** (88) — a `::before` padding stand-in; without it the
  genre tiles and placeholders collapse.
- **`dvh` / `svh`** (108) — `vh`.
- **top-level `await`** (89) — moved into a function (`main.tsx`).
- **`structuredClone`, `Object.hasOwn`, `AbortSignal.timeout`,
  `crypto.randomUUID`** — shimmed when missing.
- **Outlines don't follow rounded corners** (94) — the focus ring is a shadow.
- **`Intl.NumberFormat`** rejects `maximumFractionDigits` below the currency
  default (the Details tab's budget line) — set `minimumFractionDigits` too.

Nothing in the build fails if a later change brings one of these back: check
the built CSS (`app/dist-webos/assets/*.css`) for `@layer`, `oklch(`,
`color-mix(` outside an `@supports`, `:is(`, `:where(` and the standalone
`translate:` / `scale:` / `rotate:` / `aspect-ratio:` properties, and try the
page on a TV.

## What the TV app shows differently

TV mode (`app/src/tv/`, shared with Android TV) plus, on webOS only:

- the title's **trailer plays by itself**, muted, behind the headline after a
  moment (the Android phone app does the same, unless Data Saver is on), with a round sound button beside **My List** and **Like** (OK toggles
  it); no Trailer, Share or Download buttons (offline downloads are hidden on
  every TV);
- moving down a page of rows, a row already on screen stays where it is; the page
  scrolls only when focus reaches a row that is not wholly on screen, and that row
  then comes to the middle of the screen;
- **Like** is a round button like My List;
- the tabs under a title and Search's All / Movies / Shows filter are text tabs
  (`TvTabs`), not the phone's segmented control;
- text is larger (`WEBOS_FONT_SCALE`), set in the app's own typeface (Poppins).

## Sign-in and Premium

webOS has no browser to sign in with, so TV mode sends it to the Android TV
flow: the TV shows a code, the viewer finishes on a phone (`/tv-link` on the
backend, `/activate` on the site). That needs the backend to accept the TV
build's origin (see above) and the Auth0 application to list it under
**Allowed Web Origins** (the TV exchanges the sign-in code with Auth0 itself),
and Auth0's SDK needs an https page. **Not yet tested end to end on a webOS TV**:
the test builds ran signed out (`VITE_MOCK_AUTH`), which only draws the sign-in
screen.

The TV build sends `X-StreamVault-Client: webos/<version>` on signed-in calls
(`app/src/native/clientHeader.ts`), not `app/<version>`: it is not one of the
apps an approved account's Premium is kept to. Premium on the TV is therefore a
backend decision — `backend/src/lib/clientKind.ts` is where a `webos` client
would be recognised.
