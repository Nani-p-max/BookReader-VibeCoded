import {
  authorSlug,
  findFormatUrl,
  normalizeGutendexUrl,
  slugify,
  upgradeToHttps,
  type DownloadableBook,
} from './download-book'

export interface GutendexBook {
  id: number
  title: string
  authors: { name: string }[]
  subjects?: string[]
  download_count?: number
  media_type?: string
  formats: Record<string, string>
}

export interface GutendexResponse {
  results: GutendexBook[]
  next: string | null
}

export interface OpenLibraryDoc {
  key?: string
  title?: string
  author_name?: string[]
  cover_i?: number
  subject?: string[]
  id_project_gutenberg?: (string | number)[]
  ia?: string[]
  has_fulltext?: boolean
  public_scan_b?: boolean
  ebook_access?: string
}

export interface CatalogBook extends DownloadableBook {
  /** Stable unique identifier across Gutenberg (`pg-1342`) and Internet Archive (`ia-...`). */
  uid: string
  cover?: string
  subjects: string[]
  downloads?: number
}

export type CatalogSource = 'gutendex' | 'openlibrary' | 'opds' | 'curated'

export interface CatalogPageResult {
  books: CatalogBook[]
  nextUrl: string | null
  source: CatalogSource
  warning: string | null
}

const GUTENDEX_TIMEOUT_MS = 10_000
const OPEN_LIBRARY_TIMEOUT_MS = 10_000
const PROXY_CATALOG_TIMEOUT_MS = 8_000

const RAW_CURATED: { id: number; title: string; authors: string[]; subjects: string[] }[] = [
  {
    id: 1342,
    title: 'Pride and Prejudice',
    authors: ['Austen, Jane'],
    subjects: ['Courtship -- Fiction', 'Domestic fiction'],
  },
  {
    id: 11,
    title: "Alice's Adventures in Wonderland",
    authors: ['Carroll, Lewis'],
    subjects: ['Fantasy fiction', "Children's stories"],
  },
  {
    id: 84,
    title: 'Frankenstein; or, The Modern Prometheus',
    authors: ['Shelley, Mary Wollstonecraft'],
    subjects: ['Gothic fiction', 'Science fiction'],
  },
  {
    id: 1661,
    title: 'The Adventures of Sherlock Holmes',
    authors: ['Doyle, Arthur Conan'],
    subjects: ['Detective and mystery stories'],
  },
  {
    id: 2701,
    title: 'Moby Dick; or, The Whale',
    authors: ['Melville, Herman'],
    subjects: ['Adventure stories', 'Sea stories'],
  },
  {
    id: 345,
    title: 'Dracula',
    authors: ['Stoker, Bram'],
    subjects: ['Gothic fiction', 'Horror tales'],
  },
  {
    id: 174,
    title: 'The Picture of Dorian Gray',
    authors: ['Wilde, Oscar'],
    subjects: ['Gothic fiction', 'Philosophical fiction'],
  },
  {
    id: 98,
    title: 'A Tale of Two Cities',
    authors: ['Dickens, Charles'],
    subjects: ['Historical fiction'],
  },
]

export const CURATED_BOOKS: CatalogBook[] = RAW_CURATED.map((b) => ({
  uid: `pg-${b.id}`,
  id: b.id,
  title: b.title,
  authors: b.authors,
  epubUrl: `https://www.gutenberg.org/cache/epub/${b.id}/pg${b.id}.epub`,
  pdfUrl: undefined,
  cover: `https://www.gutenberg.org/cache/epub/${b.id}/pg${b.id}.cover.medium.jpg`,
  subjects: b.subjects,
  downloads: undefined,
}))

/** "Austen, Jane" -> "Jane Austen" for display. */
export function displayAuthor(name: string): string {
  const trimmed = name.trim()
  if (trimmed.includes(',')) {
    const [last, rest] = trimmed.split(',').map((s) => s.trim())
    return `${rest ?? ''} ${last ?? ''}`.trim()
  }
  return trimmed
}

export function buildGutendexSearchUrl(term: string): string {
  const params = new URLSearchParams({ languages: 'en' })
  if (term.trim()) {
    params.set('search', term.trim())
  } else {
    params.set('sort', 'popular')
  }
  return `https://gutendex.com/books/?${params.toString()}`
}

export function toCatalogBookFromGutendex(book: GutendexBook): CatalogBook | null {
  if (book.media_type && book.media_type.toLowerCase() === 'sound') {
    return null
  }
  const epubUrl = findFormatUrl(book.formats, 'epub')
  const pdfUrl = findFormatUrl(book.formats, 'pdf')
  if (!epubUrl && !pdfUrl) {
    return null
  }
  const rawCover = book.formats['image/jpeg']
  const cover = rawCover
    ? upgradeToHttps(rawCover)
    : book.id > 0
      ? `https://www.gutenberg.org/cache/epub/${book.id}/pg${book.id}.cover.medium.jpg`
      : undefined

  return {
    uid: `pg-${book.id}`,
    id: book.id,
    title: book.title,
    authors: (book.authors ?? []).map((a) => a.name).filter(Boolean),
    epubUrl,
    pdfUrl,
    cover,
    subjects: book.subjects ?? [],
    downloads: book.download_count,
  }
}

/**
 * Maps Open Library search docs into downloadable `CatalogBook` items.
 * Only docs with a real Project Gutenberg ID (`id_project_gutenberg`) or a
 * verified public-domain Internet Archive scan (`ia` + `public_scan_b` / `ebook_access === 'public'`)
 * are kept, preventing non-downloadable records from producing broken buttons.
 */
export function mapOpenLibraryDocs(docs: OpenLibraryDoc[]): CatalogBook[] {
  const byWorkKey = new Map<string, CatalogBook>()
  const seenUids = new Set<string>()
  let negativeSeq = 0

  for (const doc of docs) {
    const title = doc.title?.trim()
    if (!title) continue

    const pgId = (doc.id_project_gutenberg ?? [])
      .map((raw) => Number.parseInt(String(raw).trim(), 10))
      .find((n) => Number.isFinite(n) && n > 0)

    const isPublicScan =
      doc.public_scan_b === true ||
      (doc.public_scan_b !== false && doc.ebook_access === 'public')
    const iaList = isPublicScan
      ? (doc.ia ?? []).filter(
          (id): id is string => typeof id === 'string' && /^[a-zA-Z0-9._-]+$/.test(id),
        )
      : []
    const primaryIa = iaList[0]

    if (!pgId && !primaryIa) {
      continue
    }

    const authors = (doc.author_name ?? []).map((a) => a.trim()).filter(Boolean)
    const workDedupeKey = `${slugify(title)}|${authorSlug(authors[0] ?? '')}`

    let book: CatalogBook
    if (pgId) {
      const uid = `pg-${pgId}`
      if (seenUids.has(uid)) continue
      book = {
        uid,
        id: pgId,
        title,
        authors,
        epubUrl: `https://www.gutenberg.org/cache/epub/${pgId}/pg${pgId}.epub`,
        pdfUrl: primaryIa ? `https://archive.org/download/${primaryIa}/${primaryIa}.pdf` : undefined,
        ia: iaList.length > 0 ? iaList : undefined,
        cover: doc.cover_i
          ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false`
          : `https://www.gutenberg.org/cache/epub/${pgId}/pg${pgId}.cover.medium.jpg`,
        subjects: doc.subject ?? [],
        downloads: undefined,
      }
    } else {
      const iaId = primaryIa as string
      const uid = `ia-${iaId}`
      if (seenUids.has(uid)) continue
      negativeSeq += 1
      book = {
        uid,
        id: -negativeSeq,
        title,
        authors,
        epubUrl: `https://archive.org/download/${iaId}/${iaId}.epub`,
        pdfUrl: `https://archive.org/download/${iaId}/${iaId}.pdf`,
        ia: iaList,
        cover: doc.cover_i
          ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false`
          : `https://archive.org/services/img/${iaId}`,
        subjects: doc.subject ?? [],
        downloads: undefined,
      }
    }

    const existing = byWorkKey.get(workDedupeKey)
    if (existing) {
      // Upgrade an IA-only duplicate if a later edition carries an exact Gutenberg ID.
      if (existing.id <= 0 && book.id > 0) {
        seenUids.delete(existing.uid)
        seenUids.add(book.uid)
        byWorkKey.set(workDedupeKey, {
          ...book,
          pdfUrl: book.pdfUrl ?? existing.pdfUrl,
          ia: book.ia ?? existing.ia,
        })
      }
      continue
    }

    seenUids.add(book.uid)
    byWorkKey.set(workDedupeKey, book)
  }

  return [...byWorkKey.values()]
}

export function parseGutenbergOpdsXml(xmlText: string): CatalogBook[] {
  if (typeof DOMParser === 'undefined' || !xmlText.includes('<entry')) return []
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml')
  if (doc.querySelector('parsererror')) return []

  const books: CatalogBook[] = []
  const seen = new Set<number>()
  for (const entry of Array.from(doc.getElementsByTagName('entry'))) {
    const idText = entry.getElementsByTagName('id')[0]?.textContent?.trim() ?? ''
    const idMatch = idText.match(/\/ebooks\/(\d+)\.opds/)
    if (!idMatch?.[1]) continue
    const id = Number.parseInt(idMatch[1], 10)
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue

    const title = entry.getElementsByTagName('title')[0]?.textContent?.trim()
    if (!title) continue
    seen.add(id)

    const authors: string[] = []
    for (const authorEl of Array.from(entry.getElementsByTagName('author'))) {
      const name = authorEl.getElementsByTagName('name')[0]?.textContent?.trim()
      if (name) authors.push(name)
    }

    const contentText = entry.getElementsByTagName('content')[0]?.textContent ?? ''
    const dlMatch = contentText.match(/([\d,]+)\s+downloads/i)
    const downloads = dlMatch?.[1]
      ? Number.parseInt(dlMatch[1].replace(/,/g, ''), 10)
      : undefined

    let epubUrl: string | undefined = `https://www.gutenberg.org/cache/epub/${id}/pg${id}.epub`
    let pdfUrl: string | undefined
    let cover: string | undefined = `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg`

    for (const link of Array.from(entry.getElementsByTagName('link'))) {
      const type = (link.getAttribute('type') ?? '').toLowerCase()
      const href = link.getAttribute('href')?.trim()
      if (!href) continue
      const absolute = href.startsWith('http')
        ? upgradeToHttps(href)
        : `https://www.gutenberg.org${href.startsWith('/') ? '' : '/'}${href}`
      if (type.startsWith('application/epub') || type.startsWith('text/epub')) {
        epubUrl = epubUrl ?? absolute
      } else if (type.startsWith('application/pdf')) {
        pdfUrl = absolute
      } else if (type.startsWith('image/jpeg') && !href.includes('small')) {
        cover = absolute
      }
    }

    books.push({
      uid: `pg-${id}`,
      id,
      title,
      authors,
      epubUrl,
      pdfUrl,
      cover,
      subjects: [],
      downloads: Number.isFinite(downloads) ? downloads : undefined,
    })
  }
  return books
}

function combineSignalWithTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  if (!signal) return timeoutSignal
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([signal, timeoutSignal])
  }
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal.aborted || timeoutSignal.aborted) {
    controller.abort()
    return controller.signal
  }
  signal.addEventListener('abort', abort, { once: true })
  timeoutSignal.addEventListener('abort', abort, { once: true })
  return controller.signal
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Catalog request aborted', 'AbortError')
  }
}

export async function searchOpenLibraryCatalog(
  term: string,
  signal?: AbortSignal,
): Promise<CatalogBook[]> {
  const q = term.trim() || 'classic literature'
  const params = new URLSearchParams({
    q,
    ebook_access: 'public',
    fields:
      'key,title,author_name,cover_i,subject,id_project_gutenberg,ia,has_fulltext,public_scan_b,ebook_access',
    limit: '32',
  })
  const response = await fetch(`https://openlibrary.org/search.json?${params.toString()}`, {
    signal: combineSignalWithTimeout(signal, OPEN_LIBRARY_TIMEOUT_MS),
  })
  if (!response.ok) {
    throw new Error(`Open Library search failed (${response.status})`)
  }
  const data = (await response.json()) as { docs?: OpenLibraryDoc[] }
  return mapOpenLibraryDocs(data.docs ?? [])
}

export async function searchGutenbergOpdsCatalog(
  term: string,
  signal?: AbortSignal,
): Promise<CatalogBook[]> {
  const opdsTarget = term.trim()
    ? `https://www.gutenberg.org/ebooks/search.opds/?query=${encodeURIComponent(term.trim())}`
    : 'https://www.gutenberg.org/ebooks/search.opds/?sort_order=downloads'
  const encoded = encodeURIComponent(opdsTarget)
  const candidates = [
    `https://corsproxy.io/?url=${encoded}`,
    `https://api.allorigins.win/raw?url=${encoded}`,
  ]

  for (const proxyUrl of candidates) {
    throwIfAborted(signal)
    try {
      const response = await fetch(proxyUrl, {
        signal: combineSignalWithTimeout(signal, PROXY_CATALOG_TIMEOUT_MS),
      })
      if (!response.ok) continue
      const xml = await response.text()
      const parsed = parseGutenbergOpdsXml(xml)
      if (parsed.length > 0 || xml.includes('<feed')) {
        return parsed
      }
    } catch (err) {
      throwIfAborted(signal)
      void err
    }
  }
  throw new Error('Gutenberg OPDS feed unreachable')
}

async function fetchGutendexJson(
  rawUrl: string,
  allowProxyFallback: boolean,
  signal?: AbortSignal,
): Promise<GutendexResponse> {
  const normalizedUrl = normalizeGutendexUrl(rawUrl)
  try {
    const response = await fetch(normalizedUrl, {
      signal: combineSignalWithTimeout(signal, GUTENDEX_TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new Error(`Catalog request failed (${response.status})`)
    }
    return (await response.json()) as GutendexResponse
  } catch (primaryErr) {
    throwIfAborted(signal)
    if (!allowProxyFallback) throw primaryErr

    const encoded = encodeURIComponent(normalizedUrl)
    const proxies = [
      `https://corsproxy.io/?url=${encoded}`,
      `https://api.allorigins.win/raw?url=${encoded}`,
    ]
    for (const proxyUrl of proxies) {
      throwIfAborted(signal)
      try {
        const response = await fetch(proxyUrl, {
          signal: combineSignalWithTimeout(signal, PROXY_CATALOG_TIMEOUT_MS),
        })
        if (!response.ok) continue
        const data = (await response.json()) as GutendexResponse
        if (Array.isArray(data?.results)) {
          return data
        }
      } catch {
        throwIfAborted(signal)
      }
    }
    throw primaryErr
  }
}

function filterCuratedBooks(term: string): CatalogBook[] {
  const q = term.trim().toLowerCase()
  if (!q) return CURATED_BOOKS
  const matched = CURATED_BOOKS.filter(
    (b) =>
      b.title.toLowerCase().includes(q) ||
      b.authors.some((a) => a.toLowerCase().includes(q) || displayAuthor(a).toLowerCase().includes(q)) ||
      b.subjects.some((s) => s.toLowerCase().includes(q)),
  )
  return matched.length > 0 ? matched : CURATED_BOOKS
}

export async function fetchCatalogPage(
  url: string,
  opts: { append?: boolean; term?: string; signal?: AbortSignal } = {},
): Promise<CatalogPageResult> {
  const { append = false, term = '', signal } = opts

  try {
    const data = await fetchGutendexJson(url, append, signal)
    throwIfAborted(signal)
    const books = (data.results ?? [])
      .map(toCatalogBookFromGutendex)
      .filter((b): b is CatalogBook => b !== null)
    return {
      books,
      nextUrl: data.next ? normalizeGutendexUrl(data.next) : null,
      source: 'gutendex',
      warning: null,
    }
  } catch {
    throwIfAborted(signal)
    if (append) {
      throw new Error('Could not load more books. Please try again.')
    }
  }

  // Fallback Tier 1: Open Library (native CORS, real Gutenberg IDs & public Internet Archive scans)
  let openLibrarySucceededEmpty = false
  try {
    const olBooks = await searchOpenLibraryCatalog(term, signal)
    throwIfAborted(signal)
    if (olBooks.length > 0) {
      return {
        books: olBooks,
        nextUrl: null,
        source: 'openlibrary',
        warning:
          'Project Gutenberg catalog is unreachable right now — showing public-domain Open Library editions instead.',
      }
    }
    openLibrarySucceededEmpty = true
  } catch {
    throwIfAborted(signal)
  }

  // Fallback Tier 2: Project Gutenberg official OPDS feed
  try {
    const opdsBooks = await searchGutenbergOpdsCatalog(term, signal)
    throwIfAborted(signal)
    if (opdsBooks.length > 0) {
      return {
        books: opdsBooks,
        nextUrl: null,
        source: 'opds',
        warning: null,
      }
    }
  } catch {
    throwIfAborted(signal)
  }

  if (openLibrarySucceededEmpty && term.trim()) {
    return {
      books: [],
      nextUrl: null,
      source: 'openlibrary',
      warning:
        'Project Gutenberg catalog is unreachable right now — searched Open Library instead.',
    }
  }

  // Fallback Tier 3: Built-in curated classics (still downloadable via Standard Ebooks / Gutenberg mirrors)
  return {
    books: filterCuratedBooks(term),
    nextUrl: null,
    source: 'curated',
    warning: 'Could not reach the online catalogs. Showing a few classics you can still download.',
  }
}
