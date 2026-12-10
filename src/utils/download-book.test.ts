import { afterEach, describe, expect, it, vi } from 'vitest'
import { authorSlug, authorSlugVariants, downloadBookFile, titleSlug, titleSlugVariants } from './download-book'

afterEach(() => {
  vi.unstubAllGlobals()
})

function epubBlob(): Blob {
  const bytes = new Uint8Array(20_000)
  bytes[0] = 0x50 // P
  bytes[1] = 0x4b // K
  return new Blob([bytes], { type: 'application/epub+zip' })
}

describe('slug helpers', () => {
  it('converts "Last, First" author names to slug order', () => {
    expect(authorSlug('Austen, Jane')).toBe('jane-austen')
    expect(authorSlug('Doyle, Arthur Conan')).toBe('arthur-conan-doyle')
    expect(authorSlug('Jane Austen')).toBe('jane-austen')
  })

  it('strips subtitles for title slugs', () => {
    expect(titleSlug('Pride and Prejudice: A Novel')).toBe('pride-and-prejudice')
    expect(titleSlug("Alice's Adventures in Wonderland")).toBe('alice-s-adventures-in-wonderland')
  })

  it('generates Standard Ebooks slug variants', () => {
    expect(titleSlugVariants('Moby Dick; or, The Whale')).toContain('moby-dick')
    expect(authorSlugVariants('Shelley, Mary Wollstonecraft')).toContain('mary-shelley')
    expect(authorSlugVariants('Doyle, Arthur Conan')).toContain('arthur-conan-doyle')
  })
})

describe('downloadBookFile', () => {
  it('falls through CORS failures to the Standard Ebooks mirror', async () => {
    const seen: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seen.push(String(url))
        if (String(url).includes('gutenberg.org')) throw new TypeError('Failed to fetch')
        if (String(url).includes('standardebooks.org')) {
          return { ok: true, blob: async () => epubBlob() } as Response
        }
        throw new Error('unexpected url')
      }),
    )

    const file = await downloadBookFile(
      { id: 1342, title: 'Pride and Prejudice', authors: ['Austen, Jane'] },
      'epub',
    )
    expect(file.name).toBe('pride-and-prejudice.epub')
    expect(file.size).toBe(20_000)
    expect(seen[0]).toContain('proxy.corsfix.com')
    expect(seen.some((u) => u.includes('standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/'))).toBe(true)
  })

  it('follows the Standard Ebooks download-token interstitial', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        if (u.includes('gutenberg.org')) throw new TypeError('Failed to fetch')
        if (u.includes('standardebooks.org') && u.includes('download-token')) {
          return { ok: true, blob: async () => epubBlob() } as Response
        }
        if (u.includes('standardebooks.org')) {
          const html = '<meta http-equiv="refresh" content="0; url=/ebooks/herman-melville/moby-dick/downloads/herman-melville_moby-dick.epub?download-token=abc123" />'
          return { ok: true, blob: async () => new Blob([html], { type: 'text/html' }) } as Response
        }
        throw new Error('unexpected url')
      }),
    )

    const file = await downloadBookFile(
      { id: 2701, title: 'Moby Dick; or, The Whale', authors: ['Melville, Herman'] },
      'epub',
    )
    expect(file.name).toBe('moby-dick-or-the-whale.epub')
    expect(file.size).toBe(20_000)
  })

  it('resolves a Gutenberg ID for Open Library results (id=0) before downloading', async () => {
    const seen: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seen.push(String(url))
        const u = String(url)
        if (u.includes('gutendex.com')) {
          return {
            ok: true,
            json: async () => ({
              results: [
                { id: 1232, formats: { 'text/epub; charset=utf-8': 'https://www.gutenberg.org/cache/epub/1232/pg1232.epub' } },
              ],
            }),
          } as Response
        }
        if (u.includes('proxy.corsfix.com')) {
          return { ok: true, blob: async () => epubBlob() } as Response
        }
        throw new Error(`unexpected url ${u}`)
      }),
    )

    const file = await downloadBookFile(
      { id: 0, title: 'The Prince', authors: ['Niccolò Machiavelli'] },
      'epub',
    )
    expect(file.name).toBe('the-prince.epub')
    expect(seen.some((u) => u.includes('proxy.corsfix.com') && u.includes('pg1232'))).toBe(true)
  })

  it('rejects responses that are not real book files', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(['<html>nope</html>']) }) as Response),
    )
    await expect(
      downloadBookFile({ id: 1342, title: 'Pride and Prejudice', authors: ['Austen, Jane'] }, 'epub'),
    ).rejects.toThrow()
  })
})
