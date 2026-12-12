// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiscoverPage } from './DiscoverPage'
import {
  fetchCatalogPage,
  mapOpenLibraryDocs,
  parseGutenbergOpdsXml,
  toCatalogBookFromGutendex,
} from '../utils/discover-catalog'

// Tell React 19 test runner that `act(...)` is supported in this jsdom environment.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function epubBlob(): Blob {
  const bytes = new Uint8Array(16_000)
  bytes[0] = 0x50
  bytes[1] = 0x4b
  bytes[2] = 0x03
  bytes[3] = 0x04
  return new Blob([bytes], { type: 'application/epub+zip' })
}

describe('discover-catalog mapping and fallbacks', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('maps Gutendex application/epub+zip books and filters out audio-only items', () => {
    const valid = toCatalogBookFromGutendex({
      id: 1342,
      title: 'Pride and Prejudice',
      authors: [{ name: 'Austen, Jane' }],
      media_type: 'Text',
      download_count: 55_000,
      formats: {
        'application/epub+zip': 'http://www.gutenberg.org/ebooks/1342.epub3.images',
        'image/jpeg': 'http://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg',
      },
    })
    expect(valid).not.toBeNull()
    expect(valid?.epubUrl).toBe('https://www.gutenberg.org/ebooks/1342.epub3.images')
    expect(valid?.pdfUrl).toBeUndefined()
    expect(valid?.cover).toBe(
      'https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg',
    )

    const audiobook = toCatalogBookFromGutendex({
      id: 20000,
      title: 'Audio Reading',
      authors: [{ name: 'Reader' }],
      media_type: 'Sound',
      formats: {
        'audio/mpeg': 'https://www.gutenberg.org/files/20000/20000-mp3.mp3',
      },
    })
    expect(audiobook).toBeNull()
  })

  it('maps Open Library docs using id_project_gutenberg and public Internet Archive scans, dropping non-downloadable records', () => {
    const mapped = mapOpenLibraryDocs([
      {
        key: '/works/OL1W',
        title: 'Frankenstein',
        author_name: ['Mary Shelley'],
        cover_i: 999,
        id_project_gutenberg: ['84'],
        ia: ['frankenstein00shel'],
        public_scan_b: true,
      },
      {
        key: '/works/OL2W',
        title: 'Public Archive Treatise',
        author_name: ['Ada Lovelace'],
        ia: ['treatise1843love'],
        public_scan_b: true,
      },
      {
        key: '/works/OL3W',
        title: 'Modern Copyrighted Novel',
        author_name: ['Modern Author'],
        ia: ['borrowonly123'],
        public_scan_b: false,
        ebook_access: 'borrowable',
      },
    ])

    expect(mapped).toHaveLength(2)
    expect(mapped[0]).toMatchObject({
      uid: 'pg-84',
      id: 84,
      epubUrl: 'https://www.gutenberg.org/cache/epub/84/pg84.epub',
      pdfUrl: 'https://archive.org/download/frankenstein00shel/frankenstein00shel.pdf',
    })
    expect(mapped[1]).toMatchObject({
      uid: 'ia-treatise1843love',
      epubUrl: 'https://archive.org/download/treatise1843love/treatise1843love.epub',
      pdfUrl: 'https://archive.org/download/treatise1843love/treatise1843love.pdf',
    })
  })

  it('parses Project Gutenberg OPDS XML entries into downloadable books', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <id>https://www.gutenberg.org/ebooks/345.opds</id>
          <title>Dracula</title>
          <author><name>Bram Stoker</name></author>
          <content type="text">28,410 downloads in the last 30 days.</content>
          <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="/ebooks/345.epub.noimages" />
        </entry>
      </feed>`
    const parsed = parseGutenbergOpdsXml(xml)
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({
      uid: 'pg-345',
      id: 345,
      title: 'Dracula',
      authors: ['Bram Stoker'],
      downloads: 28410,
      epubUrl: 'https://www.gutenberg.org/cache/epub/345/pg345.epub',
    })
  })

  it('normalizes HTTP pagination URLs in Gutendex responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          next: 'http://gutendex.com/books?page=2&languages=en',
          results: [
            {
              id: 11,
              title: "Alice's Adventures in Wonderland",
              authors: [{ name: 'Carroll, Lewis' }],
              formats: {
                'application/epub+zip': 'https://www.gutenberg.org/ebooks/11.epub.noimages',
              },
            },
          ],
        }),
      })) as unknown as typeof fetch,
    )

    const page = await fetchCatalogPage('http://gutendex.com/books?languages=en')
    expect(page.source).toBe('gutendex')
    expect(page.nextUrl).toBe('https://gutendex.com/books/?page=2&languages=en')
    expect(page.books).toHaveLength(1)
  })
})

describe('DiscoverPage component', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('disables unavailable format buttons and supports concurrent downloads across multiple books', async () => {
    let resolveBookA: ((res: Response) => void) | undefined
    let resolveBookB: ((res: Response) => void) | undefined

    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const u = String(url)
        if (u.includes('gutendex.com/books/')) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              next: null,
              results: [
                {
                  id: 1342,
                  title: 'Pride and Prejudice',
                  authors: [{ name: 'Austen, Jane' }],
                  formats: {
                    'application/epub+zip':
                      'https://www.gutenberg.org/ebooks/1342.epub.noimages',
                  },
                },
                {
                  id: 84,
                  title: 'Frankenstein',
                  authors: [{ name: 'Shelley, Mary' }],
                  formats: {
                    'application/epub+zip': 'https://www.gutenberg.org/ebooks/84.epub.noimages',
                    'application/pdf': 'https://www.gutenberg.org/files/84/84-pdf.pdf',
                  },
                },
              ],
            }),
          } as Response)
        }
        if (u.includes('pg1342.epub')) {
          return new Promise<Response>((resolve) => {
            resolveBookA = resolve
          })
        }
        if (u.includes('84-pdf.pdf')) {
          return new Promise<Response>((resolve) => {
            resolveBookB = resolve
          })
        }
        return Promise.reject(new Error(`unexpected ${u}`))
      }),
    )

    const onImportBook = vi.fn(async () => true)
    const onNotify = vi.fn()

    await act(async () => {
      root.render(
        <DiscoverPage
          onImportBook={onImportBook}
          onBackToShelf={() => undefined}
          onNotify={onNotify}
        />,
      )
    })

    const cards = container.querySelectorAll('.discover-card')
    expect(cards).toHaveLength(2)

    const cardAButtons = cards[0]!.querySelectorAll('button')
    const cardAEpub = cardAButtons[0]!
    const cardAPdf = cardAButtons[1]!
    // Pride and Prejudice has no PDF in formats -> PDF button is disabled, EPUB is enabled.
    expect(cardAEpub.disabled).toBe(false)
    expect(cardAPdf.disabled).toBe(true)

    const cardBButtons = cards[1]!.querySelectorAll('button')
    const cardBEpub = cardBButtons[0]!
    const cardBPdf = cardBButtons[1]!
    expect(cardBEpub.disabled).toBe(false)
    expect(cardBPdf.disabled).toBe(false)

    // Start downloading Book A (EPUB) and Book B (PDF) concurrently.
    await act(async () => {
      cardAEpub.click()
      cardBPdf.click()
    })

    expect(cardAEpub.textContent).toBe('Downloading…')
    expect(cardAEpub.disabled).toBe(true)
    expect(cardBPdf.textContent).toBe('Downloading…')
    expect(cardBPdf.disabled).toBe(true)

    // Finish Book B first — Book A must remain in Downloading… state!
    const pdfBytes = new Uint8Array(16_000)
    pdfBytes.set([0x25, 0x50, 0x44, 0x46, 0x2d])
    await act(async () => {
      resolveBookB?.({
        ok: true,
        blob: async () => new Blob([pdfBytes], { type: 'application/pdf' }),
      } as Response)
    })

    expect(cardBPdf.textContent).toBe('PDF')
    expect(cardBPdf.disabled).toBe(false)
    expect(cardAEpub.textContent).toBe('Downloading…')
    expect(cardAEpub.disabled).toBe(true)

    // Finish Book A.
    await act(async () => {
      resolveBookA?.({
        ok: true,
        blob: async () => epubBlob(),
      } as Response)
    })

    expect(cardAEpub.textContent).toBe('EPUB')
    expect(cardAEpub.disabled).toBe(false)
    expect(onImportBook).toHaveBeenCalledTimes(2)
  })

  it('shows Retry button even when falling back to curated books, and falls back to generated cover on img error', async () => {
    let online = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (!online) throw new TypeError('Network unreachable')
        return {
          ok: true,
          json: async () => ({
            next: null,
            results: [
              {
                id: 1342,
                title: 'Pride and Prejudice',
                authors: [{ name: 'Austen, Jane' }],
                formats: {
                  'application/epub+zip':
                    'https://www.gutenberg.org/ebooks/1342.epub.noimages',
                  'image/jpeg': 'https://www.gutenberg.org/broken-cover.jpg',
                },
              },
            ],
          }),
        } as Response
      }),
    )

    await act(async () => {
      root.render(
        <DiscoverPage
          onImportBook={async () => true}
          onBackToShelf={() => undefined}
          onNotify={() => undefined}
        />,
      )
    })

    // Curated fallback banner is shown WITH a visible Retry button.
    const alertBox = container.querySelector('.discover-error')
    expect(alertBox?.textContent).toContain('Could not reach the online catalogs')
    const retryBtn = alertBox?.querySelector('button')
    expect(retryBtn?.textContent).toBe('Retry')

    // Simulate network recovery and click Retry.
    online = true
    await act(async () => {
      retryBtn?.click()
    })

    expect(container.querySelector('.discover-error')).toBeNull()
    const img = container.querySelector('.discover-cover img') as HTMLImageElement | null
    expect(img).not.toBeNull()

    // Trigger image load failure -> generated typographic cover replaces broken <img>.
    await act(async () => {
      img?.dispatchEvent(new Event('error'))
    })

    expect(container.querySelector('.discover-cover img')).toBeNull()
    expect(container.querySelector('.discover-cover-generated')?.textContent).toContain(
      'Pride and Prejudice',
    )
  })
})
