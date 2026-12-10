import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchOnlineCover, upgradeGoogleThumbnail } from './cover-fetch'

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body,
  } as Response
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchOnlineCover', () => {
  it('returns the Google Books thumbnail upgraded to HTTPS', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('googleapis.com/books/v1/volumes')
      expect(url).toContain(encodeURIComponent('Dune'))
      return jsonResponse({
        items: [
          {
            volumeInfo: {
              imageLinks: { thumbnail: 'http://books.google.com/thumb.jpg' },
            },
          },
        ],
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const cover = await fetchOnlineCover('Dune', 'Frank Herbert')
    expect(cover).toBe('https://books.google.com/thumb.jpg?zoom=1')
  })

  it('upgrades Google thumbnail URLs to the larger zoom and drops the curl edge', () => {
    const upgraded = upgradeGoogleThumbnail('http://books.google.com/books/content?id=x&zoom=5&edge=curl')
    expect(upgraded.startsWith('https://')).toBe(true)
    expect(upgraded).toContain('zoom=1')
    expect(upgraded).not.toContain('edge=curl')
    expect(upgraded).not.toContain('zoom=5')
  })

  it('falls back to Open Library when Google Books has no cover', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('googleapis.com')) return jsonResponse({ items: [] })
      expect(url).toContain('openlibrary.org/search.json')
      return jsonResponse({ docs: [{ cover_i: 12345 }] })
    })
    vi.stubGlobal('fetch', fetchMock)

    const cover = await fetchOnlineCover('Dune')
    expect(cover).toBe('https://covers.openlibrary.org/b/id/12345-L.jpg')
  })

  it('returns undefined when nothing is found anywhere', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ docs: [] })),
    )
    expect(await fetchOnlineCover('A Book That Does Not Exist')).toBeUndefined()
  })

  it('cleans up filename-style titles before querying', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain(encodeURIComponent('the left hand of darkness'))
      return jsonResponse({ items: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    // Second call (Open Library) gets the same mocked empty response shape:
    // items empty for Google, docs missing for Open Library.
    await fetchOnlineCover('the_left-hand  of_darkness')
    expect(fetchMock).toHaveBeenCalled()
  })
})
