import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  authorSlug,
  authorSlugVariants,
  buildArchiveCorsUrl,
  downloadBookFile,
  pickBestArchiveFile,
  rankIaIdentifiers,
  titleSlug,
  titleSlugVariants,
} from './download-book'

afterEach(() => {
  vi.unstubAllGlobals()
})

function epubBlob(): Blob {
  const bytes = new Uint8Array(20_000)
  bytes[0] = 0x50 // P
  bytes[1] = 0x4b // K
  return new Blob([bytes], { type: 'application/epub+zip' })
}

function pdfBlob(): Blob {
  const bytes = new Uint8Array(20_000)
  bytes[0] = 0x25 // %
  bytes[1] = 0x50 // P
  bytes[2] = 0x44 // D
  bytes[3] = 0x46 // F
  return new Blob([bytes], { type: 'application/pdf' })
}

describe('slug helpers', () => {
  it('converts "Last, First" and dated author names to slug order', () => {
    expect(authorSlug('Austen, Jane')).toBe('jane-austen')
    expect(authorSlug('Austen, Jane, 1775-1817')).toBe('jane-austen')
    expect(authorSlug('Doyle, Arthur Conan')).toBe('arthur-conan-doyle')
    expect(authorSlug('Jane Austen')).toBe('jane-austen')
  })

  it('strips subtitles for title slugs', () => {
    expect(titleSlug('Pride and Prejudice: A Novel')).toBe('pride-and-prejudice')
    expect(titleSlug("Alice's Adventures in Wonderland")).toBe('alice-s-adventures-in-wonderland')
  })

  it('generates Standard Ebooks slug variants with semicolon-stripped title first', () => {
    const variants = titleSlugVariants('Moby Dick; or, The Whale')
    expect(variants[0]).toBe('moby-dick')
    expect(variants).toContain('moby-dick-or-the-whale')
    expect(authorSlugVariants('Shelley, Mary Wollstonecraft')).toContain('mary-shelley')
    expect(authorSlugVariants('Doyle, Arthur Conan')).toContain('arthur-conan-doyle')
  })
})

describe('Internet Archive helpers', () => {
  it('ranks IA identifiers with Gutenberg/Standard Ebooks first and filters audiobooks/lending IDs', () => {
    expect(
      rankIaIdentifiers([
        'bwb_KS-179-237',
        'pride_and_prejudice_librivox',
        'pride0000aust',
        'prideprejudice00austuoft',
        'prideprejudice01342gut',
        'isbn_9780141439518',
        'prideprejudice01342gut',
      ]),
    ).toEqual([
      'prideprejudice01342gut',
      'prideprejudice00austuoft',
      'pride0000aust',
      'isbn_9780141439518',
    ])
  })

  it('picks the best unencrypted public EPUB and PDF files', () => {
    const files = [
      { name: 'book_encrypted.epub', size: '500000' },
      { name: 'book_private.epub', size: '500000', private: 'true' },
      { name: 'book_images.epub', size: '25000000' },
      { name: 'pg1342.epub', size: '650000' },
      { name: 'book_bw.pdf', format: 'Grayscale PDF', size: '12000000' },
      { name: 'book.pdf', format: 'Text PDF', size: '18000000' },
    ]
    expect(pickBestArchiveFile(files, 'epub')?.name).toBe('pg1342.epub')
    expect(pickBestArchiveFile(files, 'pdf')?.name).toBe('book.pdf')
    expect(pickBestArchiveFile([{ name: 'tiny.epub', size: '120' }], 'epub')).toBeNull()
  })

  it('builds encoded cors.archive.org URLs', () => {
    expect(buildArchiveCorsUrl('my item', 'sub/file name.epub')).toBe(
      'https://cors.archive.org/cors/my%20item/sub/file%20name.epub',
    )
  })
})

describe('downloadBookFile', () => {
  it('downloads EPUB directly from Standard Ebooks when available', async () => {
    const seen: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seen.push(String(url))
        if (String(url).includes('standardebooks.org')) {
          return { ok: true, blob: async () => epubBlob() } as Response
        }
        throw new Error(`unexpected url ${url}`)
      }),
    )

    const file = await downloadBookFile(
      { id: '/works/OL66554W', title: 'Pride and Prejudice', authors: ['Austen, Jane'] },
      'epub',
    )
    expect(file.name).toBe('pride-and-prejudice.epub')
    expect(file.size).toBe(20_000)
    expect(seen).toEqual([
      'https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/jane-austen_pride-and-prejudice.epub',
    ])
  })

  it('follows the Standard Ebooks download-token interstitial', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        if (u.includes('standardebooks.org') && u.includes('download-token')) {
          return { ok: true, blob: async () => epubBlob() } as Response
        }
        if (u.includes('standardebooks.org')) {
          const html =
            '<meta http-equiv="refresh" content="0; url=/ebooks/herman-melville/moby-dick/downloads/herman-melville_moby-dick.epub?download-token=abc123" />'
          return { ok: true, blob: async () => new Blob([html], { type: 'text/html' }) } as Response
        }
        throw new Error(`unexpected url ${u}`)
      }),
    )

    const file = await downloadBookFile(
      { id: 'curated:moby-dick', title: 'Moby Dick; or, The Whale', authors: ['Melville, Herman'] },
      'epub',
    )
    expect(file.name).toBe('moby-dick-or-the-whale.epub')
    expect(file.size).toBe(20_000)
  })

  it('falls through Standard Ebooks 404 to Internet Archive iaIds for EPUB and PDF', async () => {
    const seen: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        seen.push(u)
        if (u.includes('standardebooks.org')) {
          return { ok: false, status: 404 } as Response
        }
        if (u === 'https://archive.org/metadata/theadventuresofs01661gut') {
          return {
            ok: true,
            json: async () => ({
              metadata: {},
              files: [
                { name: 'pg1661.epub', format: 'EPUB', size: '510000' },
                { name: 'pg1661.pdf', format: 'Text PDF', size: '1200000' },
              ],
            }),
          } as Response
        }
        if (u === 'https://cors.archive.org/cors/theadventuresofs01661gut/pg1661.epub') {
          return { ok: true, blob: async () => epubBlob() } as Response
        }
        if (u === 'https://cors.archive.org/cors/theadventuresofs01661gut/pg1661.pdf') {
          return { ok: true, blob: async () => pdfBlob() } as Response
        }
        throw new Error(`unexpected url ${u}`)
      }),
    )

    const epubFile = await downloadBookFile(
      {
        id: '/works/OL1W',
        title: 'The Adventures of Sherlock Holmes',
        authors: ['Arthur Conan Doyle'],
        iaIds: ['theadventuresofs01661gut'],
      },
      'epub',
    )
    expect(epubFile.name).toBe('the-adventures-of-sherlock-holmes.epub')
    expect(seen).toContain('https://cors.archive.org/cors/theadventuresofs01661gut/pg1661.epub')

    const pdfFile = await downloadBookFile(
      {
        id: '/works/OL1W',
        title: 'The Adventures of Sherlock Holmes',
        authors: ['Arthur Conan Doyle'],
        iaIds: ['theadventuresofs01661gut'],
      },
      'pdf',
    )
    expect(pdfFile.name).toBe('the-adventures-of-sherlock-holmes.pdf')
    expect(pdfFile.type).toBe('application/pdf')
  })

  it('skips restricted IA items and falls back to Archive.org search', async () => {
    const seen: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        seen.push(u)
        if (u.includes('standardebooks.org')) return { ok: false, status: 404 } as Response
        if (u === 'https://archive.org/metadata/restricted0000item') {
          return {
            ok: true,
            json: async () => ({
              metadata: { 'access-restricted-item': 'true' },
              files: [{ name: 'restricted_encrypted.epub', size: '500000' }],
            }),
          } as Response
        }
        if (u.includes('archive.org/advancedsearch.php')) {
          return {
            ok: true,
            json: async () => ({
              response: { docs: [{ identifier: 'theprince1232gut' }] },
            }),
          } as Response
        }
        if (u === 'https://archive.org/metadata/theprince1232gut') {
          return {
            ok: true,
            json: async () => ({
              metadata: {},
              files: [{ name: 'pg1232.epub', size: '320000' }],
            }),
          } as Response
        }
        if (u === 'https://cors.archive.org/cors/theprince1232gut/pg1232.epub') {
          return { ok: true, blob: async () => epubBlob() } as Response
        }
        throw new Error(`unexpected url ${u}`)
      }),
    )

    const file = await downloadBookFile(
      {
        id: '/works/OL2W',
        title: 'The Prince',
        authors: ['Niccolo Machiavelli'],
        iaIds: ['restricted0000item'],
      },
      'epub',
    )
    expect(file.name).toBe('the-prince.epub')
    expect(seen.some((u) => u.includes('archive.org/advancedsearch.php'))).toBe(true)
    expect(seen).toContain('https://cors.archive.org/cors/theprince1232gut/pg1232.epub')
  })

  it('rejects responses that are not real book files', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        if (u.includes('archive.org/metadata')) {
          return {
            ok: true,
            json: async () => ({ metadata: {}, files: [{ name: 'bad.epub', size: '50000' }] }),
          } as Response
        }
        if (u.includes('archive.org/advancedsearch.php')) {
          return { ok: true, json: async () => ({ response: { docs: [] } }) } as Response
        }
        return { ok: true, blob: async () => new Blob(['<html>nope</html>']) } as Response
      }),
    )
    await expect(
      downloadBookFile({ id: 1342, title: 'Pride and Prejudice', authors: ['Austen, Jane'] }, 'epub'),
    ).rejects.toThrow('All download sources failed for this book.')
  })
})
