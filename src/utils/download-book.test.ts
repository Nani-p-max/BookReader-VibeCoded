import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  authorSlug,
  authorSlugVariants,
  bookFileName,
  downloadBookFile,
  findFormatUrl,
  isValidBookBlob,
  normalizeGutendexUrl,
  proxyUrls,
  titleSlug,
  titleSlugVariants,
} from './download-book'

afterEach(() => {
  vi.unstubAllGlobals()
})

function epubBlob(size = 20_000): Blob {
  const bytes = new Uint8Array(size)
  bytes[0] = 0x50 // P
  bytes[1] = 0x4b // K
  bytes[2] = 0x03
  bytes[3] = 0x04
  return new Blob([bytes], { type: 'application/epub+zip' })
}

function pdfBlob(size = 20_000): Blob {
  const bytes = new Uint8Array(size)
  bytes[0] = 0x25 // %
  bytes[1] = 0x50 // P
  bytes[2] = 0x44 // D
  bytes[3] = 0x46 // F
  bytes[4] = 0x2d // -
  return new Blob([bytes], { type: 'application/pdf' })
}

describe('URL and format helpers', () => {
  it('normalizes Gutendex URLs to HTTPS and ensures trailing slash on /books/', () => {
    expect(normalizeGutendexUrl('http://gutendex.com/books?page=2&languages=en')).toBe(
      'https://gutendex.com/books/?page=2&languages=en',
    )
    expect(normalizeGutendexUrl('https://gutendex.com/books/?search=austen')).toBe(
      'https://gutendex.com/books/?search=austen',
    )
  })

  it('matches Gutendex application/epub+zip format keys and upgrades HTTP URLs', () => {
    const formats = {
      'application/epub+zip': 'http://www.gutenberg.org/ebooks/1342.epub.noimages',
      'application/octet-stream': 'https://www.gutenberg.org/cache/epub/1342/pg1342-h.zip',
      'application/pdf': 'http://www.gutenberg.org/files/1342/1342-pdf.pdf',
    }
    expect(findFormatUrl(formats, 'epub')).toBe(
      'https://www.gutenberg.org/ebooks/1342.epub.noimages',
    )
    expect(findFormatUrl(formats, 'pdf')).toBe('https://www.gutenberg.org/files/1342/1342-pdf.pdf')
  })

  it('encodes query-bearing target URLs across all CORS proxies', () => {
    const urls = proxyUrls('http://www.gutenberg.org/ebooks/1342.epub?foo=1&bar=2')
    const codetabs = urls.find((u) => u.includes('api.codetabs.com'))
    expect(codetabs).toBe(
      `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent('https://www.gutenberg.org/ebooks/1342.epub?foo=1&bar=2')}`,
    )
  })
})

describe('slug and filename helpers', () => {
  it('converts "Last, First" author names to slug order', () => {
    expect(authorSlug('Austen, Jane')).toBe('jane-austen')
    expect(authorSlug('Doyle, Arthur Conan')).toBe('arthur-conan-doyle')
    expect(authorSlug('Jane Austen')).toBe('jane-austen')
  })

  it('strips subtitles for title slugs', () => {
    expect(titleSlug('Pride and Prejudice: A Novel')).toBe('pride-and-prejudice')
    expect(titleSlug("Alice's Adventures in Wonderland")).toBe(
      'alice-s-adventures-in-wonderland',
    )
  })

  it('generates Standard Ebooks slug variants', () => {
    expect(titleSlugVariants('Moby Dick; or, The Whale')).toContain('moby-dick')
    expect(authorSlugVariants('Shelley, Mary Wollstonecraft')).toContain('mary-shelley')
    expect(authorSlugVariants('Doyle, Arthur Conan')).toContain('arthur-conan-doyle')
  })

  it('bounds long book filenames and handles non-Latin titles safely', () => {
    const longTitle =
      'The Life and Strange Surprizing Adventures of Robinson Crusoe of York Mariner Who Lived Eight and Twenty Years All Alone'
    const name = bookFileName({ id: 521, title: longTitle }, 'epub')
    expect(name.endsWith('.epub')).toBe(true)
    expect(name.length).toBeLessThanOrEqual(85)
    expect(bookFileName({ id: 1342, title: '吾輩は猫である' }, 'epub')).toBe('gutenberg-1342.epub')
    expect(bookFileName({ id: -3, title: '???' }, 'pdf')).toBe('book.pdf')
  })
})

describe('isValidBookBlob', () => {
  it('rejects HTML or JSON error bodies even when large or starting with ASCII PK', async () => {
    const htmlError = new Blob(['<html><body>Rate limit exceeded</body></html>'.repeat(600)], {
      type: 'text/html',
    })
    expect(await isValidBookBlob(htmlError, 'epub')).toBe(false)

    const fakeAsciiPk = new Blob(['PK rate limit error message '.repeat(500)], {
      type: 'text/plain',
    })
    expect(await isValidBookBlob(fakeAsciiPk, 'epub')).toBe(false)

    const htmlHeaderResponse = {
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    } as Response
    expect(await isValidBookBlob(epubBlob(4_096), 'epub', htmlHeaderResponse)).toBe(false)
  })

  it('accepts valid compact EPUB and PDF binaries', async () => {
    expect(await isValidBookBlob(epubBlob(3_000), 'epub')).toBe(true)
    expect(await isValidBookBlob(pdfBlob(3_000), 'pdf')).toBe(true)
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
    expect(
      seen.some((u) =>
        u.includes('standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/'),
      ),
    ).toBe(true)
  })

  it('follows the Standard Ebooks download-token interstitial (including &amp; entities)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        if (u.includes('gutenberg.org')) throw new TypeError('Failed to fetch')
        if (u.includes('standardebooks.org') && u.includes('download-token=abc123')) {
          return { ok: true, blob: async () => epubBlob() } as Response
        }
        if (u.includes('standardebooks.org')) {
          const html =
            '<meta http-equiv="refresh" content="0; URL=/ebooks/herman-melville/moby-dick/downloads/herman-melville_moby-dick.epub?source=feed&amp;download-token=abc123" />'
          return {
            ok: true,
            blob: async () => new Blob([html], { type: 'text/html' }),
          } as Response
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

  it('resolves a Gutenberg ID via Gutendex application/epub+zip for id=0 books', async () => {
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
                {
                  id: 1232,
                  formats: {
                    'application/epub+zip':
                      'https://www.gutenberg.org/ebooks/1232.epub.noimages',
                  },
                },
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

  it('uses pre-populated Archive.org URLs on Open Library books without calling dead Gutendex', async () => {
    const seen: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        seen.push(u)
        if (u.includes('archive.org/download/ flatland00abbo'.trim())) {
          return { ok: true, blob: async () => pdfBlob() } as Response
        }
        if (u.includes('flatland00abbo.pdf')) {
          return { ok: true, blob: async () => pdfBlob() } as Response
        }
        throw new Error(`unexpected url ${u}`)
      }),
    )

    const file = await downloadBookFile(
      {
        id: -1,
        title: 'Flatland',
        authors: ['Edwin A. Abbott'],
        pdfUrl: 'https://archive.org/download/flatland00abbo/flatland00abbo.pdf',
      },
      'pdf',
    )
    expect(file.name).toBe('flatland.pdf')
    expect(seen.some((u) => u.includes('gutendex.com'))).toBe(false)
  })

  it('skips duplicate proxies when primary Gutenberg path returns 404 and tries secondary -images.epub', async () => {
    const seen: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        seen.push(u)
        if (u.includes('pg9999.epub')) {
          return { ok: false, status: 404 } as Response
        }
        if (u.includes('standardebooks.org')) {
          return { ok: false, status: 404 } as Response
        }
        if (u.includes('pg9999-images.epub')) {
          return { ok: true, blob: async () => epubBlob() } as Response
        }
        return { ok: false, status: 502 } as Response
      }),
    )

    const file = await downloadBookFile(
      { id: 9999, title: 'Illustrated Specimen', authors: ['Author, Test'] },
      'epub',
    )
    expect(file.name).toBe('illustrated-specimen.epub')
    // Only the first attempt on www.gutenberg.org/.../pg9999.epub needed to 404 before skipping its direct + 3 remaining proxies.
    expect(
      seen.filter((u) =>
        decodeURIComponent(u).includes('www.gutenberg.org/cache/epub/9999/pg9999.epub'),
      ).length,
    ).toBe(1)
  })

  it('rejects responses that are not real book files', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({ ok: true, blob: async () => new Blob(['<html>nope</html>']) }) as Response,
      ),
    )
    await expect(
      downloadBookFile(
        { id: 1342, title: 'Pride and Prejudice', authors: ['Austen, Jane'] },
        'epub',
      ),
    ).rejects.toThrow()
  })
})
