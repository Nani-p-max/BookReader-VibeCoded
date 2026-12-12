import { rankIaIdentifiers, type DownloadableBook } from './download-book'

export const PAGE_SIZE = 24

export type CatalogSource = 'openlibrary' | 'archive' | 'curated'

export interface DiscoverBook extends DownloadableBook {
  id: string
  cover?: string
  subjects: string[]
  editions?: number
  downloads?: number
}

export interface CatalogPageResult {
  books: DiscoverBook[]
  source: CatalogSource
  page: number
  hasMore: boolean
  notice?: string
}

export const POPULAR_SEARCHES = [
  'Jane Austen',
  'Sherlock Holmes',
  'Science fiction',
  'Philosophy',
  'Mark Twain',
  'Poetry',
]

export const CURATED_BOOKS: DiscoverBook[] = [
  {
    id: 'curated:pride-and-prejudice',
    title: 'Pride and Prejudice',
    authors: ['Jane Austen'],
    cover: 'https://covers.openlibrary.org/b/id/14348537-M.jpg?default=false',
    subjects: ['Fiction', 'Romance', 'Classic Literature'],
    iaIds: ['synapseml_gutenberg_pride_and_prejudice_by_jane_austen'],
  },
  {
    id: 'curated:alice-in-wonderland',
    title: "Alice's Adventures in Wonderland",
    authors: ['Lewis Carroll'],
    cover: 'https://covers.openlibrary.org/b/id/10527843-M.jpg?default=false',
    subjects: ['Fantasy', 'Children', 'Classic Literature'],
  },
  {
    id: 'curated:frankenstein',
    title: 'Frankenstein; or, The Modern Prometheus',
    authors: ['Mary Shelley'],
    cover: 'https://covers.openlibrary.org/b/id/12356249-M.jpg?default=false',
    subjects: ['Gothic fiction', 'Science fiction', 'Horror'],
  },
  {
    id: 'curated:sherlock-holmes',
    title: 'The Adventures of Sherlock Holmes',
    authors: ['Arthur Conan Doyle'],
    cover: 'https://covers.openlibrary.org/b/id/6717853-M.jpg?default=false',
    subjects: ['Mystery', 'Detective stories', 'Classic Literature'],
    iaIds: ['theadventuresofs01661gut'],
  },
  {
    id: 'curated:moby-dick',
    title: 'Moby-Dick; or, The Whale',
    authors: ['Herman Melville'],
    subjects: ['Adventure', 'Sea stories', 'Classic Literature'],
  },
  {
    id: 'curated:dracula',
    title: 'Dracula',
    authors: ['Bram Stoker'],
    cover: 'https://covers.openlibrary.org/b/id/12216503-M.jpg?default=false',
    subjects: ['Gothic fiction', 'Horror', 'Classic Literature'],
  },
  {
    id: 'curated:dorian-gray',
    title: 'The Picture of Dorian Gray',
    authors: ['Oscar Wilde'],
    cover: 'https://covers.openlibrary.org/b/id/14314858-M.jpg?default=false',
    subjects: ['Fiction', 'Gothic fiction', 'Philosophy'],
    iaIds: ['pictureofdoriang00wild_5'],
  },
  {
    id: 'curated:tale-of-two-cities',
    title: 'A Tale of Two Cities',
    authors: ['Charles Dickens'],
    subjects: ['Historical fiction', 'Classic Literature'],
  },
]

const CATALOG_TIMEOUT_MS = 12_000
const SOLR_SPECIAL_CHARS = /[+\-&|!(){}[\]^"~*?:\\/]/g
const NOISY_SUBJECT_PATTERNS = [
  /accessible book/i,
  /protected daisy/i,
  /in library/i,
  /overdrive/i,
  /large type/i,
  /lending library/i,
  /open library/i,
  /popular print disabled/i,
  /internet archive/i,
  /^fiction,\s*general$/i,
]

export function sanitizeSearchQuery(term: string): string {
  return term.replace(SOLR_SPECIAL_CHARS, ' ').replace(/\s+/g, ' ').trim()
}

/** Strips trailing birth/death years and converts "Last, First" -> "First Last". */
export function displayAuthor(name: string): string {
  const withoutYears = name
    .replace(/\s*\(\d{4}\s*-\s*(?:\d{4})?\)\s*$/g, '')
    .replace(/,\s*\d{4}\s*-\s*(?:\d{4})?\s*$/g, '')
    .trim()
  if (withoutYears.includes(',')) {
    const [last, rest] = withoutYears.split(',').map((s) => s.trim())
    return `${rest} ${last}`.trim()
  }
  return withoutYears
}

export function cleanSubjects(subjects: string[] | string | undefined, max = 3): string[] {
  const list = Array.isArray(subjects)
    ? subjects
    : typeof subjects === 'string'
      ? subjects.split(',').map((s) => s.trim())
      : []

  const seen = new Set<string>()
  const cleaned: string[] = []
  for (const raw of list) {
    const tag = raw.trim()
    if (!tag || tag.length > 36) continue
    if (NOISY_SUBJECT_PATTERNS.some((pattern) => pattern.test(tag))) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    cleaned.push(tag)
    if (cleaned.length >= max) break
  }
  return cleaned
}

function createRequestSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  if (!externalSignal) {
    return { signal: timeoutSignal, cleanup: () => undefined }
  }
  if (typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([externalSignal, timeoutSignal]), cleanup: () => undefined }
  }
  const controller = new AbortController()
  const onAbort = () => controller.abort(externalSignal.reason)
  const onTimeout = () => controller.abort(timeoutSignal.reason)
  if (externalSignal.aborted) {
    controller.abort(externalSignal.reason)
  } else {
    externalSignal.addEventListener('abort', onAbort, { once: true })
    timeoutSignal.addEventListener('abort', onTimeout, { once: true })
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      externalSignal.removeEventListener('abort', onAbort)
      timeoutSignal.removeEventListener('abort', onTimeout)
    },
  }
}

interface OpenLibraryDoc {
  key?: string
  title?: string
  author_name?: string[]
  cover_i?: number
  subject?: string[]
  ia?: string[]
  edition_count?: number
}

interface OpenLibraryResponse {
  numFound?: number
  docs?: OpenLibraryDoc[]
}

export async function searchOpenLibraryCatalog(
  term: string,
  page = 1,
  signal?: AbortSignal,
): Promise<{ books: DiscoverBook[]; hasMore: boolean }> {
  const clean = sanitizeSearchQuery(term)
  const params = new URLSearchParams({
    q: clean ? `(${clean}) AND ebook_access:public` : 'subject:classics AND ebook_access:public',
    language: 'eng',
    fields: 'key,title,author_name,cover_i,subject,ia,edition_count',
    limit: String(PAGE_SIZE),
    page: String(page),
  })
  if (!clean) {
    params.set('sort', 'editions')
  }

  const req = createRequestSignal(CATALOG_TIMEOUT_MS, signal)
  try {
    const response = await fetch(`https://openlibrary.org/search.json?${params.toString()}`, {
      signal: req.signal,
    })
    if (!response.ok) throw new Error(`Open Library search failed (${response.status})`)
    const data = (await response.json()) as OpenLibraryResponse
    const books: DiscoverBook[] = (data.docs ?? [])
      .filter((doc): doc is OpenLibraryDoc & { title: string } => Boolean(doc.title))
      .map((doc, index) => ({
        id: doc.key || `ol:${page}:${index}`,
        title: doc.title,
        authors: doc.author_name ?? [],
        cover: doc.cover_i
          ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg?default=false`
          : undefined,
        subjects: cleanSubjects(doc.subject),
        iaIds: rankIaIdentifiers(doc.ia ?? []).slice(0, 12),
        editions: doc.edition_count,
      }))

    const total = data.numFound ?? 0
    return {
      books,
      hasMore: page * PAGE_SIZE < total && books.length > 0,
    }
  } finally {
    req.cleanup()
  }
}

interface ArchiveSearchDoc {
  identifier?: string
  title?: string
  creator?: string | string[]
  downloads?: number
  subject?: string | string[]
}

interface ArchiveSearchResponse {
  response?: {
    numFound?: number
    docs?: ArchiveSearchDoc[]
  }
}

function normalizeCreators(creator: string | string[] | undefined): string[] {
  if (Array.isArray(creator)) return creator.filter(Boolean)
  if (typeof creator === 'string' && creator.trim()) return [creator.trim()]
  return []
}

export async function searchArchiveCatalog(
  term: string,
  page = 1,
  signal?: AbortSignal,
): Promise<{ books: DiscoverBook[]; hasMore: boolean }> {
  const clean = sanitizeSearchQuery(term)
  const baseFilter =
    'mediatype:texts AND format:EPUB AND language:eng AND NOT access-restricted-item:true AND NOT subject:(erotic OR erotica OR pornography)'
  const query = clean
    ? `(${clean}) AND ${baseFilter}`
    : `collection:(gutenberg OR standard_ebooks) AND ${baseFilter}`

  const params = new URLSearchParams({
    q: query,
    rows: String(PAGE_SIZE),
    page: String(page),
    output: 'json',
  })
  for (const field of ['identifier', 'title', 'creator', 'downloads', 'subject']) {
    params.append('fl[]', field)
  }
  if (!clean) {
    params.append('sort[]', 'downloads desc')
  }

  const req = createRequestSignal(CATALOG_TIMEOUT_MS, signal)
  try {
    const response = await fetch(`https://archive.org/advancedsearch.php?${params.toString()}`, {
      signal: req.signal,
    })
    if (!response.ok) throw new Error(`Internet Archive search failed (${response.status})`)
    const data = (await response.json()) as ArchiveSearchResponse
    const books: DiscoverBook[] = (data.response?.docs ?? [])
      .filter(
        (doc): doc is ArchiveSearchDoc & { identifier: string; title: string } =>
          Boolean(doc.identifier && doc.title),
      )
      .map((doc) => ({
        id: `ia:${doc.identifier}`,
        title: doc.title,
        authors: normalizeCreators(doc.creator),
        cover: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
        subjects: cleanSubjects(doc.subject),
        iaIds: [doc.identifier],
        downloads: typeof doc.downloads === 'number' ? doc.downloads : undefined,
      }))

    const total = data.response?.numFound ?? 0
    return {
      books,
      hasMore: page * PAGE_SIZE < total && books.length > 0,
    }
  } finally {
    req.cleanup()
  }
}

export async function fetchDiscoverCatalog(
  term: string,
  opts?: {
    page?: number
    preferredSource?: Exclude<CatalogSource, 'curated'>
    signal?: AbortSignal
  },
): Promise<CatalogPageResult> {
  const page = opts?.page ?? 1
  const signal = opts?.signal

  if (page > 1 && opts?.preferredSource === 'archive') {
    const res = await searchArchiveCatalog(term, page, signal)
    return { ...res, source: 'archive', page }
  }

  try {
    const res = await searchOpenLibraryCatalog(term, page, signal)
    return { ...res, source: 'openlibrary', page }
  } catch (err) {
    if (signal?.aborted) throw err
    if (page > 1) throw err
  }

  try {
    const res = await searchArchiveCatalog(term, 1, signal)
    if (res.books.length > 0) {
      return {
        ...res,
        source: 'archive',
        page: 1,
        notice: 'Open Library is unreachable right now — showing Internet Archive results instead.',
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err
  }

  return {
    books: CURATED_BOOKS,
    source: 'curated',
    page: 1,
    hasMore: false,
    notice: 'Could not reach the online catalogs. Showing a few classics you can still download.',
  }
}
