// Builds the IPK: webos/dist/ (appinfo, loader page with the app's address, icons) → webos/out/*.ipk
// Usage: WEBOS_APP_URL=https://<APP_HOST>/ npm run package
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const url = process.env.WEBOS_APP_URL
// https anywhere; plain http only to a machine on the home network (testing a build served from your Mac)
const LAN_HTTP = /^http:\/\/(?:localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)(?::\d+)?\/[^\s'"<>]*$/
if (!url || !(/^https:\/\/[^\s'"<>]+$/.test(url) || LAN_HTTP.test(url))) {
  console.error('Set WEBOS_APP_URL to the https:// address the TV build is served from, e.g.\n  WEBOS_APP_URL=https://tv.example.org/ npm run package\n(or http://<your Mac\'s LAN address>:<port>/ to test a build served from the Mac)')
  process.exit(1)
}

const dist = path.join(root, 'dist')
const out = path.join(root, 'out')
rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })
mkdirSync(out, { recursive: true })

cpSync(path.join(root, 'appinfo.json'), path.join(dist, 'appinfo.json'))
cpSync(path.join(root, 'assets'), path.join(dist, 'assets'), { recursive: true })
writeFileSync(path.join(dist, 'index.html'), readFileSync(path.join(root, 'index.html'), 'utf8').replace('__APP_URL__', url))

execFileSync(path.join(root, 'node_modules/.bin/ares-package'), [dist, '--outdir', out], { stdio: 'inherit' })
