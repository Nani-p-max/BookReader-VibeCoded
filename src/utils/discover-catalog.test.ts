import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanSubjects,
  CURATED_BOOKS,
  displayAuthor,
  fetchDiscoverCatalog,
  sanitizeSearchQuery,
} from './discover-catalog'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('discover catalog helpers', () => {
  it('strips Solr operators and punctuation from search queries', () => {
    expect(sanitizeSearchQuery('  "Sherlock: Holmes" + (1892)!  ')).toBe('Sherlock Holmes 1892')
    expect(sanitizeSearchQuery('***')).toBe('')
  })

  it('formats author names and strips trailing date ranges', () => {
    expect(displayAuthor('Austen, Jane')).toBe('Jane Austen')
    expect(displayAuthor('Austen, Jane, 1775-1817')).toBe('Jane Austen')
    expect(displayAuthor('Doyle, Arthur Conan (1859-1930)')).toBe('Arthur Conan Doyle')
    expect(displayAuthor('Jane Austen')).toBe('Jane Austen')
  })

  it('cleans, deduplicates, and caps subjects from arrays or strings', () => {
    expect(
      cleanSubjects([
        'Accessible book',
        'Protected DAISY',
        'Classic Literature',
        'classic literature',
        'OverDrive',
        'Fiction',
        'This subject string is deliberately way too long to fit cleanly on a card chip',
        'Mystery',
        'Detective stories',
      ]),
    ).toEqual(['Classic Literature', 'Fiction', 'Mystery'])

    expect(cleanSubjects('In library, Philosophy, Ethics')).toEqual(['Philosophy', 'Ethics'])
  })
})

describe('fetchDiscoverCatalog', () => {
  it('queries Open Library public classics with editions sort in browse mode', async () => {
    const seenUrls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seenUrls.push(String(url))
        return {
          ok: true,
          json: async () => ({
            numFound: 100,
            docs: [
              {
                key: '/works/OL66554W',
                title: 'Pride and Prejudice',
                author_name: ['Jane Austen'],
                cover_i: 14348537,
                subject: ['Accessible book', 'Romance', 'Classic Literature'],
                ia: ['bwb_KS-179-237', 'pride0000aust', 'pride1342gut'],
                edition_count: 4042,
              },
            ],
          }),
        } as Response
      }),
    )

    const result = await fetchDiscoverCatalog('')
    const parsed = new URL(seenUrls[0])
    expect(parsed.origin + parsed.pathname).toBe('https://openlibrary.org/search.json')
    expect(parsed.searchParams.get('q')).toBe('subject:classics AND ebook_access:public')
    expect(parsed.searchParams.get('sort')).toBe('editions')
    expect(parsed.searchParams.get('language')).toBe('eng')

    expect(result.source).toBe('openlibrary')
    expect(result.hasMore).toBe(true)
    expect(result.notice).toBeUndefined()
    expect(result.books).toEqual([
      {
        id: '/works/OL66554W',
        title: 'Pride and Prejudice',
        authors: ['Jane Austen'],
        cover: 'https://covers.openlibrary.org/b/id/14348537-M.jpg?default=false',
        subjects: ['Romance', 'Classic Literature'],
        iaIds: ['pride1342gut', 'pride0000aust'],
        editions: 4042,
      },
    ])
  })

  it('uses relevance ranking (no sort=editions) for keyword searches', async () => {
    const seenUrls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seenUrls.push(String(url))
        return {
          ok: true,
          json: async () => ({ numFound: 1, docs: [{ key: '/works/OL1W', title: 'A Study in Scarlet' }] }),
        } as Response
      }),
    )

    const result = await fetchDiscoverCatalog('Sherlock Holmes')
    const parsed = new URL(seenUrls[0])
    expect(parsed.searchParams.get('q')).toBe('(Sherlock Holmes) AND ebook_access:public')
    expect(parsed.searchParams.get('sort')).toBeNull()
    expect(result.hasMore).toBe(false)
  })

  it('falls back to Internet Archive on page 1 when Open Library fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        if (u.includes('openlibrary.org')) {
          return { ok: false, status: 503 } as Response
        }
        if (u.includes('archive.org/advancedsearch.php')) {
          return {
            ok: true,
            json: async () => ({
              response: {
                numFound: 50,
                docs: [
                  {
                    identifier: 'theadventuresofs01661gut',
                    title: 'The Adventures of Sherlock Holmes',
                    creator: 'Doyle, Arthur Conan, 1859-1930',
                    downloads: 12345,
                    subject: ['Detective stories', 'Protected DAISY'],
                  },
                ],
              },
            }),
          } as Response
        }
        throw new Error(`unexpected url ${u}`)
      }),
    )

    const result = await fetchDiscoverCatalog('Sherlock Holmes')
    expect(result.source).toBe('archive')
    expect(result.hasMore).toBe(true)
    expect(result.notice).toContain('Internet Archive')
    expect(result.books[0]).toEqual({
      id: 'ia:theadventuresofs01661gut',
      title: 'The Adventures of Sherlock Holmes',
      authors: ['Doyle, Arthur Conan, 1859-1930'],
      cover: 'https://archive.org/services/img/theadventuresofs01661gut',
      subjects: ['Detective stories'],
      iaIds: ['theadventuresofs01661gut'],
      downloads: 12345,
    })
  })

  it('falls back to CURATED_BOOKS when both online catalogs fail on page 1', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Network down')
      }),
    )

    const result = await fetchDiscoverCatalog('')
    expect(result.source).toBe('curated')
    expect(result.hasMore).toBe(false)
    expect(result.books).toEqual(CURATED_BOOKS)
    expect(result.notice).toContain('Could not reach the online catalogs')
  })

  it('queries Internet Archive directly for page 2 when preferredSource is archive and throws on failure', async () => {
    const seenUrls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seenUrls.push(String(url))
        return { ok: false, status: 500 } as Response
      }),
    )

    await expect(
      fetchDiscoverCatalog('Sherlock Holmes', { page: 2, preferredSource: 'archive' }),
    ).rejects.toThrow('Internet Archive search failed')
    expect(seenUrls).toHaveLength(1)
    expect(seenUrls[0]).toContain('archive.org/advancedsearch.php')
    expect(seenUrls[0]).toContain('page=2')
  })

  it('re-throws without falling back when the caller AbortSignal is aborted', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(async () => {
      controller.abort()
      throw new DOMException('Aborted', 'AbortError')
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      fetchDiscoverCatalog('Austen', { signal: controller.signal }),
    ).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
