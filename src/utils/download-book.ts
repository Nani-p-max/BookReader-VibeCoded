/**
 * Downloads a public-domain ebook file in the browser so it can be imported
 * straight onto the shelf.
 *
 * Sources, in order:
 *  1. Direct EPUB/PDF URL if already provided on the book record
 *  2. Standard Ebooks (direct CORS-enabled EPUBs for classic literature)
 *  3. Internet Archive CORS downloads (`cors.archive.org`) via the book's
 *     known `iaIds` or an Archive.org metadata search fallback
 *
 * Every candidate response is validated by minimum size and magic bytes
 * (`PK` for EPUB, `%PDF` for PDF) before being accepted.
 */

export interface DownloadableBook {
  id: string | number
  title: string
  authors: string[]
  iaIds?: string[]
  epubUrl?: string
  pdfUrl?: string
}

export interface ArchiveFileEntry {
  name: string
  format?: string
  size?: string | number
  private?: string | boolean
}

const MIN_BOOK_BYTES = 10_000
const MAX_ARCHIVE_BYTES = 100_000_000
const COMPACT_EPUB_BYTES = 15_000_000
const PREFERRED_PDF_BYTES = 45_000_000
const SOLR_SPECIAL_CHARS = /[+\-&|!(){}[\]^"~*?:\\/]/g

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function stripAuthorDates(name: string): string {
  return name
    .replace(/\s*\(\d{4}\s*-\s*(?:\d{4})?\)\s*$/g, '')
    .replace(/,\s*\d{4}\s*-\s*(?:\d{4})?\s*$/g, '')
    .trim()
}

/** "Austen, Jane" / "Austen, Jane, 1775-1817" -> "jane-austen"; "Jane Austen" -> "jane-austen" */
export function authorSlug(name: string): string {
  const clean = stripAuthorDates(name)
  if (clean.includes(',')) {
    const [last, rest] = clean.split(',').map((s) => s.trim())
    return slugify(`${rest} ${last}`)
  }
  return slugify(clean)
}

/** Strips subtitle for slug purposes: "Pride and Prejudice: A Novel" -> "pride-and-prejudice" */
export function titleSlug(title: string): string {
  return slugify(title.split(':')[0] ?? title)
}

/** "Mary Wollstonecraft Shelley" -> also "mary-shelley" */
export function authorSlugVariants(name: string): string[] {
  const clean = stripAuthorDates(name)
  const full = authorSlug(clean)
  const parts = clean.includes(',')
    ? [...(clean.split(',')[1]?.trim().split(/\s+/) ?? []), clean.split(',')[0]?.trim() ?? '']
    : clean.trim().split(/\s+/)
  const first = parts[0] ?? ''
  const last = parts[parts.length - 1] ?? ''
  const short = slugify(`${first} ${last}`)
  return [...new Set([full, short].filter(Boolean))]
}

/** Title slug guesses: pre-semicolon, pre-colon, and first two words. */
export function titleSlugVariants(title: string): string[] {
  const beforeSemicolon = title.split(';')[0] ?? title
  const beforeColon = title.split(':')[0] ?? title
  const firstTwo = beforeColon.trim().split(/\s+/).slice(0, 2).join(' ')
  return [
    ...new Set(
      [slugify(beforeSemicolon), slugify(beforeColon), slugify(firstTwo)].filter((s) => s.length > 1),
    ),
  ]
}

function standardEbooksUrls(book: DownloadableBook): string[] {
  const author = book.authors[0]
  if (!author) return []
  const urls: string[] = []
  for (const a of authorSlugVariants(author)) {
    for (const t of titleSlugVariants(book.title)) {
      urls.push(`https://standardebooks.org/ebooks/${a}/${t}/downloads/${a}_${t}.epub`)
    }
  }
  return [...new Set(urls)]
}

/**
 * Ranks Internet Archive identifiers by likelihood of offering clean,
 * unrestricted, compact public-domain EPUB/PDF files, dropping audiobooks
 * and lending-only entries.
 */
export function rankIaIdentifiers(iaIds: string[]): string[] {
  const seen = new Set<string>()
  const tier0: string[] = []
  const tier1: string[] = []
  const tier2: string[] = []

  for (const raw of iaIds) {
    const id = raw.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)

    if (/_librivox$/i.test(id) || /audiobook/i.test(id) || /^bwb_/i.test(id) || /inlibrary/i.test(id)) {
      continue
    }

    if (/gut$/i.test(id) || /gutenberg/i.test(id) || /standardebooks/i.test(id)) {
      tier0.push(id)
    } else if (!/^isbn_/i.test(id) && !id.includes('0000')) {
      tier1.push(id)
    } else {
      tier2.push(id)
    }
  }

  return [...tier0, ...tier1, ...tier2]
}

function parseFileSize(size: string | number | undefined): number {
  if (size === undefined || size === '') return Number.NaN
  return Number(size)
}

/** Selects the best public, unencrypted EPUB or PDF file from an Archive.org item's file list. */
export function pickBestArchiveFile(
  files: ArchiveFileEntry[],
  ext: 'epub' | 'pdf',
): ArchiveFileEntry | null {
  const suffix = `.${ext}`
  const candidates = files.filter((file) => {
    if (!file.name) return false
    if (file.private === true || file.private === 'true') return false
    if (/_encrypted\.(epub|pdf)$/i.test(file.name)) return false
    if (!file.name.toLowerCase().endsWith(suffix)) return false
    const size = parseFileSize(file.size)
    if (Number.isFinite(size) && (size < MIN_BOOK_BYTES || size > MAX_ARCHIVE_BYTES)) return false
    return true
  })

  if (candidates.length === 0) return null

  const sorted = [...candidates].sort((a, b) => {
    const sizeA = parseFileSize(a.size)
    const sizeB = parseFileSize(b.size)
    const normSizeA = Number.isFinite(sizeA) ? sizeA : Number.POSITIVE_INFINITY
    const normSizeB = Number.isFinite(sizeB) ? sizeB : Number.POSITIVE_INFINITY

    if (ext === 'epub') {
      const compactA = Number.isFinite(sizeA) && sizeA <= COMPACT_EPUB_BYTES ? 0 : 1
      const compactB = Number.isFinite(sizeB) && sizeB <= COMPACT_EPUB_BYTES ? 0 : 1
      if (compactA !== compactB) return compactA - compactB

      const pgA = /(?:^|\/)pg\d+\.epub$/i.test(a.name) ? 0 : 1
      const pgB = /(?:^|\/)pg\d+\.epub$/i.test(b.name) ? 0 : 1
      if (pgA !== pgB) return pgA - pgB

      return normSizeA - normSizeB
    }

    const prefA =
      a.format === 'Text PDF' &&
      !/_(?:bw|text)\.pdf$/i.test(a.name) &&
      (!Number.isFinite(sizeA) || sizeA <= PREFERRED_PDF_BYTES)
        ? 0
        : 1
    const prefB =
      b.format === 'Text PDF' &&
      !/_(?:bw|text)\.pdf$/i.test(b.name) &&
      (!Number.isFinite(sizeB) || sizeB <= PREFERRED_PDF_BYTES)
        ? 0
        : 1
    if (prefA !== prefB) return prefA - prefB

    return normSizeA - normSizeB
  })

  return sorted[0] ?? null
}

export function buildArchiveCorsUrl(iaId: string, fileName: string): string {
  const encodedPath = fileName
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  return `https://cors.archive.org/cors/${encodeURIComponent(iaId)}/${encodedPath}`
}

async function blobMagic(blob: Blob): Promise<string> {
  const buf = await blob.slice(0, 5).arrayBuffer()
  return new TextDecoder().decode(buf)
}

function isValidBookBlob(blob: Blob, ext: 'epub' | 'pdf', magic: string): boolean {
  if (blob.size < MIN_BOOK_BYTES) return false
  return ext === 'epub' ? magic.startsWith('PK') : magic.startsWith('%PDF')
}

async function fetchAndValidateBook(
  url: string,
  ext: 'epub' | 'pdf',
  timeoutMs = 30_000,
): Promise<Blob | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!response.ok) return null
    let blob = await response.blob()
    let magic = await blobMagic(blob)

    // Standard Ebooks serves an HTML interstitial first; the real file is
    // behind a meta-refresh to a download-token URL. Follow it manually
    // (fetch does not honor meta refreshes).
    if (!isValidBookBlob(blob, ext, magic) && url.includes('standardebooks.org')) {
      const html = await blob.text()
      const match = html.match(/(?:url=|href=")([^"']*download-token=[^"']*)/)
      if (!match?.[1]) return null
      const tokenUrl = new URL(match[1], url).toString()
      const tokenResponse = await fetch(tokenUrl, { signal: AbortSignal.timeout(timeoutMs) })
      if (!tokenResponse.ok) return null
      blob = await tokenResponse.blob()
      magic = await blobMagic(blob)
    }

    return isValidBookBlob(blob, ext, magic) ? blob : null
  } catch {
    return null
  }
}

async function resolveArchiveFileUrl(iaId: string, ext: 'epub' | 'pdf'): Promise<string | null> {
  try {
    const response = await fetch(`https://archive.org/metadata/${encodeURIComponent(iaId)}`, {
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) return null
    const data = (await response.json()) as {
      metadata?: { 'access-restricted-item'?: string | boolean }
      files?: ArchiveFileEntry[]
    }
    if (
      data.metadata?.['access-restricted-item'] === 'true' ||
      data.metadata?.['access-restricted-item'] === true
    ) {
      return null
    }
    const picked = pickBestArchiveFile(data.files ?? [], ext)
    return picked ? buildArchiveCorsUrl(iaId, picked.name) : null
  } catch {
    return null
  }
}

function extractAuthorSurname(author: string): string {
  const clean = stripAuthorDates(author)
  if (!clean) return ''
  const raw = clean.includes(',')
    ? (clean.split(',')[0]?.trim() ?? '')
    : (clean.trim().split(/\s+/).at(-1) ?? '')
  return raw.replace(SOLR_SPECIAL_CHARS, ' ').replace(/\s+/g, ' ').trim()
}

async function searchArchiveIdentifiersForBook(
  book: DownloadableBook,
  ext: 'epub' | 'pdf',
): Promise<string[]> {
  const baseTitle = (book.title.split(/[:;[]/)[0] ?? book.title)
    .replace(SOLR_SPECIAL_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!baseTitle) return []

  const surname = book.authors[0] ? extractAuthorSurname(book.authors[0]) : ''
  const authorClause = surname ? ` AND creator:(${surname})` : ''
  const formatClause =
    ext === 'epub' ? 'format:EPUB' : '(format:"Text PDF" OR format:"Additional Text PDF")'
  const query = `title:(${baseTitle})${authorClause} AND mediatype:texts AND ${formatClause} AND NOT access-restricted-item:true`

  const params = new URLSearchParams({
    q: query,
    'fl[]': 'identifier',
    'sort[]': 'downloads desc',
    rows: '6',
    output: 'json',
  })

  try {
    const response = await fetch(`https://archive.org/advancedsearch.php?${params.toString()}`, {
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return []
    const data = (await response.json()) as {
      response?: { docs?: { identifier?: string }[] }
    }
    const ids = (data.response?.docs ?? [])
      .map((d) => d.identifier)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
    return rankIaIdentifiers(ids)
  } catch {
    return []
  }
}

function buildDownloadFile(blob: Blob, book: DownloadableBook, ext: 'epub' | 'pdf'): File {
  const mime = ext === 'epub' ? 'application/epub+zip' : 'application/pdf'
  const baseName = titleSlug(book.title) || slugify(String(book.id)) || 'book'
  return new File([blob], `${baseName}.${ext}`, { type: mime })
}

export async function downloadBookFile(
  book: DownloadableBook,
  ext: 'epub' | 'pdf',
): Promise<File> {
  const directUrl = ext === 'epub' ? book.epubUrl : book.pdfUrl
  if (directUrl) {
    const blob = await fetchAndValidateBook(directUrl, ext)
    if (blob) return buildDownloadFile(blob, book, ext)
  }

  if (ext === 'epub') {
    for (const url of standardEbooksUrls(book).slice(0, 4)) {
      const blob = await fetchAndValidateBook(url, ext, 8_000)
      if (blob) return buildDownloadFile(blob, book, ext)
    }
  }

  const checkedIa = new Set<string>()
  const knownIa = rankIaIdentifiers(book.iaIds ?? []).slice(0, 6)
  for (const iaId of knownIa) {
    checkedIa.add(iaId)
    const fileUrl = await resolveArchiveFileUrl(iaId, ext)
    if (!fileUrl) continue
    const blob = await fetchAndValidateBook(fileUrl, ext)
    if (blob) return buildDownloadFile(blob, book, ext)
  }

  const searchedIa = await searchArchiveIdentifiersForBook(book, ext)
  let remaining = 5
  for (const iaId of searchedIa) {
    if (checkedIa.has(iaId)) continue
    checkedIa.add(iaId)
    if (remaining-- <= 0) break
    const fileUrl = await resolveArchiveFileUrl(iaId, ext)
    if (!fileUrl) continue
    const blob = await fetchAndValidateBook(fileUrl, ext)
    if (blob) return buildDownloadFile(blob, book, ext)
  }

  throw new Error('All download sources failed for this book.')
}
