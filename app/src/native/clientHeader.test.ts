import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'

mock.module('./platform', () => ({ APP_VERSION: '9.9.9', isWebos: false }))
const { CLIENT_HEADER, markAppRequests } = await import('./clientHeader')

const API = 'https://api.example.test'

describe('markAppRequests', () => {
  const realWindow = globalThis.window
  let sent: Headers[]
  let fakeFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

  beforeEach(() => {
    sent = []
    fakeFetch = (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(new Headers(init?.headers))
      return Promise.resolve(new Response('{}'))
    }
    globalThis.window = { fetch: fakeFetch } as unknown as Window & typeof globalThis
    markAppRequests(API)
  })

  afterEach(() => {
    globalThis.window = realWindow
  })

  test('marks a signed-in call to the backend', async () => {
    await window.fetch(`${API}/me/access`, { headers: { Authorization: 'Bearer t' } })
    expect(sent[0].get(CLIENT_HEADER)).toBe('app/9.9.9')
    expect(sent[0].get('Authorization')).toBe('Bearer t')
  })

  // The TV build shares the entry point but is not one of the apps Premium is kept to: it says what it is
  test('the webOS TV build says webos, not app', async () => {
    globalThis.window = { fetch: fakeFetch } as unknown as Window & typeof globalThis
    markAppRequests(API, () => true)
    await window.fetch(`${API}/me/access`, { headers: { Authorization: 'Bearer t' } })
    expect(sent[0].get(CLIENT_HEADER)).toBe('webos/9.9.9')
  })

  // A custom header makes the browser send a CORS preflight first — a second round trip per search or title
  test('leaves anonymous backend calls alone, so they need no preflight', async () => {
    await window.fetch(`${API}/tmdb/search/hybrid?query=x`)
    await window.fetch(`${API}/tmdb/movie/1`, { headers: { Accept: 'application/json' } })
    expect(sent.map((h) => h.get(CLIENT_HEADER))).toEqual([null, null])
  })

  // While Premium is free for everyone, a guest's Premium calls must say they come from the app
  test('marks a guest’s Premium calls, with no sign-in', async () => {
    await window.fetch(`${API}/debrid/media-search?tmdbId=1`)
    await window.fetch(`${API}/debrid/play`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })
    expect(sent.map((h) => h.get(CLIENT_HEADER))).toEqual(['app/9.9.9', 'app/9.9.9'])
    expect(sent[1].get('Content-Type')).toBe('application/json')
  })

  test('never marks calls to other hosts', async () => {
    await window.fetch('https://elsewhere.test/x', { headers: { Authorization: 'Bearer t' } })
    expect(sent[0].get(CLIENT_HEADER)).toBeNull()
  })
})
