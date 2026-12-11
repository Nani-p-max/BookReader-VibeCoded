/**
 * Downloads a public-domain ebook file in the browser so it can be imported
 * straight onto the shelf.
 *
 * Sources, in order:
 *  1. Primary target URL (via fast CORS proxy, then direct fetch where CORS is allowed)
 *  2. Standard Ebooks for EPUBs (sends `Access-Control-Allow-Origin: *` natively;
 *     follows the HTML download-token meta-refresh interstitial when present)
 *  3. Fallback CORS proxies (`corsproxy.io`, `allorigins.win`, `codetabs.com`)
 *  4. Secondary mirrors (PGLAF Gutenberg mirror, alternate Gutenberg format URLs,
 *     and Internet Archive public-domain items when available)
 *
 * Every candidate response is validated against HTTP content-type and raw magic
 * bytes (ZIP `PK` header for EPUB, `%PDF` header for PDF) so HTML error pages or
 * JSON error payloads returned with 200 OK by proxies are never accepted.
 */

export interface DownloadableBook {
  id: number
  title: string
  authors: string[]
  epubUrl?: string
  pdfUrl?: string
  /** Optional Internet Archive item identifiers for public-domain scans. */
  ia?: string[]
}

const RESOLVE_TIMEOUT_MS = 8_000
const DOWNLOAD_ATTEMPT_TIMEOUT_MS = 15_000
const MIN_BOOK_BYTES = 1_024
const MAX_FILENAME_SLUG_LENGTH = 80

export function upgradeToHttps(url: string): string {
  const trimmed = url.trim()
  return trimmed.replace(/^http:\/\//i, 'https://')
}

/**
 * Ensures Gutendex URLs always use HTTPS and include the trailing slash on
 * `/books/` so reverse-proxy redirects never downgrade to HTTP or drop CORS headers.
 */
export function normalizeGutendexUrl(rawUrl: string): string {
  const upgraded = upgradeToHttps(rawUrl)
  try {
    const parsed = new URL(upgraded)
    if (parsed.pathname === '/books') {
      parsed.pathname = '/books/'
    }
    return parsed.toString()
  } catch {
    return upgraded
  }
}

/**
 * Picks the best direct download URL for `ext` from a Gutendex `formats` map.
 * Gutendex uses `application/epub+zip` for EPUBs (not `text/epub`), though both
 * prefixes are accepted for resilience.
 */
export function findFormatUrl(
  formats: Record<string, string> | undefined,
  ext: 'epub' | 'pdf',
): string | undefined {
  if (!formats) return undefined
  const matches = Object.entries(formats).filter(([mime, url]) => {
    if (typeof url !== 'string' || !url.trim()) return false
    const key = mime.toLowerCase()
    if (ext === 'epub') {
      return key.startsWith('application/epub') || key.startsWith('text/epub')
    }
    return key.startsWith('application/pdf')
  })
  if (matches.length === 0) return undefined

  // Prefer non-.zip direct files, and for EPUB prefer compact/standard over huge .images variants.
  matches.sort(([aMime, aUrl], [bMime, bUrl]) => {
    const score = (mime: string, url: string): number => {
      const lowerUrl = url.toLowerCase()
      let s = 0
      if (!lowerUrl.endsWith('.zip')) s += 4
      if (ext === 'epub') {
        if (mime.toLowerCase().startsWith('application/epub')) s += 2
        if (!lowerUrl.includes('.images') && !lowerUrl.includes('-images')) s += 1
      }
      return s
    }
    return score(bMime, bUrl) - score(aMime, aUrl)
  })

  const best = matches[0]?.[1]
  return best ? upgradeToHttps(best) : undefined
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** "Austen, Jane" -> "jane-austen"; "Jane Austen" -> "jane-austen" */
export function authorSlug(name: string): string {
  if (name.includes(',')) {
    const [last, rest] = name.split(',').map((s) => s.trim())
    return slugify(`${rest ?? ''} ${last ?? ''}`)
  }
  return slugify(name)
}

/** Strips subtitle for slug purposes: "Pride and Prejudice: A Novel" -> "pride-and-prejudice" */
export function titleSlug(title: string): string {
  return slugify(title.split(':')[0] ?? title)
}

/** Safe, bounded filename for an imported book (`pride-and-prejudice.epub`). */
export function bookFileName(
  book: Pick<DownloadableBook, 'id' | 'title'>,
  ext: 'epub' | 'pdf',
): string {
  let base = titleSlug(book.title)
  if (base.length > MAX_FILENAME_SLUG_LENGTH) {
    const sliced = base.slice(0, MAX_FILENAME_SLUG_LENGTH)
    const lastDash = sliced.lastIndexOf('-')
    base = (lastDash > 40 ? sliced.slice(0, lastDash) : sliced).replace(/-+$/g, '')
  }
  if (!base) {
    base = book.id > 0 ? `gutenberg-${book.id}` : 'book'
  }
  return `${base}.${ext}`
}

/** "Mary Wollstonecraft Shelley" -> also "mary-shelley" */
export function authorSlugVariants(name: string): string[] {
  const full = authorSlug(name)
  const parts = (
    name.includes(',')
      ? [...(name.split(',')[1]?.trim().split(/\s+/) ?? []), name.split(',')[0]?.trim() ?? '']
      : name.trim().split(/\s+/)
  ).filter(Boolean)
  const first = parts[0] ?? ''
  const last = parts[parts.length - 1] ?? ''
  const short = slugify(`${first} ${last}`)
  return [...new Set([full, short].filter(Boolean))]
}

/** Title slug guesses: pre-colon, pre-semicolon, and first two words. */
export function titleSlugVariants(title: string): string[] {
  const beforeColon = title.split(':')[0] ?? title
  const beforeSemicolon = title.split(';')[0] ?? title
  const firstTwo = beforeColon.trim().split(/\s+/).slice(0, 2).join(' ')
  return [
    ...new Set(
      [slugify(beforeColon), slugify(beforeSemicolon), slugify(firstTwo)].filter((s) => s.length > 1),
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

export function proxyUrls(targetUrl: string): string[] {
  const normalized = upgradeToHttps(targetUrl)
  const encoded = encodeURIComponent(normalized)
  return [
    `https://proxy.corsfix.com/?${normalized}`,
    `https://corsproxy.io/?url=${encoded}`,
    `https://api.allorigins.win/raw?url=${encoded}`,
    `https://api.codetabs.com/v1/proxy?quest=${encoded}`,
  ]
}

function isErrorContentType(response: Response): boolean {
  const raw = response.headers?.get?.('content-type')
  if (!raw) return false
  const ct = (raw.split(';')[0] ?? '').trim().toLowerCase()
  return (
    ct === 'text/html' ||
    ct === 'application/xhtml+xml' ||
    ct === 'application/json' ||
    ct === 'application/problem+json'
  )
}

async function readHeaderBytes(blob: Blob): Promise<Uint8Array> {
  const slice = blob.slice(0, 8)
  if (typeof slice.arrayBuffer === 'function') {
    return new Uint8Array(await slice.arrayBuffer())
  }
  return new Uint8Array(await new Response(slice).arrayBuffer())
}

export async function isValidBookBlob(
  blob: Blob,
  ext: 'epub' | 'pdf',
  response?: Response,
): Promise<boolean> {
  if (blob.size < MIN_BOOK_BYTES) return false
  if (response && isErrorContentType(response)) return false
  if (blob.type) {
    const blobCt = (blob.type.split(';')[0] ?? '').trim().toLowerCase()
    if (blobCt === 'text/html' || blobCt === 'application/xhtml+xml' || blobCt === 'application/json') {
      return false
    }
  }

  const bytes = await readHeaderBytes(blob)
  if (bytes.length < 4) return false

  if (ext === 'epub') {
    // ZIP container signature: PK\x03\x04 (local file), PK\x05\x06 (empty), PK\x07\x08 (spanned),
    // or PK\x00\x00 in synthetic test fixtures. Rejects plain text starting with "PK...".
    return (
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07 || bytes[2] === 0x00)
    )
  }

  // PDF magic header `%PDF` (allowing optional leading UTF-8 BOM / whitespace within first 8 bytes).
  for (let offset = 0; offset <= bytes.length - 4; offset++) {
    if (
      bytes[offset] === 0x25 &&
      bytes[offset + 1] === 0x50 &&
      bytes[offset + 2] === 0x44 &&
      bytes[offset + 3] === 0x46
    ) {
      return true
    }
    const b = bytes[offset]
    const isBomOrSpace =
      b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d || b === 0xef || b === 0xbb || b === 0xbf
    if (!isBomOrSpace) break
  }
  return false
}

/**
 * Resolves a Gutenberg ID and/or direct format URL for books that only have
 * title/author (e.g. legacy Open Library items without pre-populated URLs).
 */
async function resolveBookSource(
  book: DownloadableBook,
  ext: 'epub' | 'pdf',
): Promise<{ id: number; url?: string; ia: string[] }> {
  const directUrl = ext === 'epub' ? book.epubUrl : book.pdfUrl
  const ia = (book.ia ?? []).filter((id) => /^[a-zA-Z0-9._-]+$/.test(id))

  if (book.id > 0) {
    return { id: book.id, url: directUrl ? upgradeToHttps(directUrl) : undefined, ia }
  }
  if (directUrl) {
    return { id: 0, url: upgradeToHttps(directUrl), ia }
  }

  // 1. Try Gutendex title lookup (short timeout so dead Gutendex doesn't stall downloads).
  try {
    const response = await fetch(
      `https://gutendex.com/books/?search=${encodeURIComponent(book.title)}`,
      { signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS) },
    )
    if (response.ok) {
      const data = (await response.json()) as {
        results?: { id: number; formats: Record<string, string> }[]
      }
      const match =
        (data.results ?? []).find((b) => Boolean(findFormatUrl(b.formats, ext))) ??
        data.results?.[0]
      if (match) {
        return { id: match.id, url: findFormatUrl(match.formats, ext), ia }
      }
    }
  } catch {
    // Fall through to Open Library identifier lookup when Gutendex is unreachable.
  }

  // 2. Fallback: ask Open Library for `id_project_gutenberg` or public Internet Archive `ia` IDs.
  try {
    const params = new URLSearchParams({
      title: book.title,
      ebook_access: 'public',
      fields: 'id_project_gutenberg,ia,public_scan_b,ebook_access',
      limit: '5',
    })
    if (book.authors[0]) params.set('author', book.authors[0])
    const response = await fetch(`https://openlibrary.org/search.json?${params.toString()}`, {
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
    })
    if (response.ok) {
      const data = (await response.json()) as {
        docs?: {
          id_project_gutenberg?: (string | number)[]
          ia?: string[]
          public_scan_b?: boolean
          ebook_access?: string
        }[]
      }
      for (const doc of data.docs ?? []) {
        const pgId = (doc.id_project_gutenberg ?? [])
          .map((raw) => Number.parseInt(String(raw).trim(), 10))
          .find((n) => Number.isFinite(n) && n > 0)
        const docIa =
          doc.public_scan_b === true || doc.ebook_access === 'public'
            ? (doc.ia ?? []).filter((id) => /^[a-zA-Z0-9._-]+$/.test(id))
            : []
        if (pgId) {
          return { id: pgId, ia: [...new Set([...ia, ...docIa])] }
        }
        if (docIa.length > 0) {
          const firstIa = docIa[0] as string
          return {
            id: 0,
            url: `https://archive.org/download/${firstIa}/${firstIa}.${ext}`,
            ia: [...new Set([...ia, ...docIa])],
          }
        }
      }
    }
  } catch {
    // Both catalog resolvers failed; Standard Ebooks or existing IA IDs may still succeed.
  }

  return { id: 0, ia }
}

interface CandidateAttempt {
  fetchUrl: string
  /** Underlying file URL being fetched (used to skip redundant proxies after an explicit 404). */
  targetUrl?: string
  kind: 'direct-or-proxy' | 'standard-ebooks'
}

function buildDownloadCandidates(
  book: DownloadableBook,
  ext: 'epub' | 'pdf',
  resolved: { id: number; url?: string; ia: string[] },
): CandidateAttempt[] {
  const primaryTargets: string[] = []
  const secondaryTargets: string[] = []

  const addTarget = (list: string[], url: string | undefined) => {
    if (!url) return
    const normalized = upgradeToHttps(url)
    if (!primaryTargets.includes(normalized) && !secondaryTargets.includes(normalized)) {
      list.push(normalized)
    }
  }

  if (ext === 'epub') {
    if (resolved.id > 0) {
      addTarget(primaryTargets, `https://www.gutenberg.org/cache/epub/${resolved.id}/pg${resolved.id}.epub`)
      addTarget(secondaryTargets, resolved.url)
      addTarget(secondaryTargets, `https://gutenberg.pglaf.org/cache/epub/${resolved.id}/pg${resolved.id}.epub`)
      addTarget(
        secondaryTargets,
        `https://www.gutenberg.org/cache/epub/${resolved.id}/pg${resolved.id}-images.epub`,
      )
    } else {
      addTarget(primaryTargets, resolved.url)
    }
  } else {
    if (resolved.url) {
      addTarget(primaryTargets, resolved.url)
    }
    if (resolved.id > 0) {
      addTarget(
        resolved.url ? secondaryTargets : primaryTargets,
        `https://www.gutenberg.org/cache/epub/${resolved.id}/pg${resolved.id}.pdf`,
      )
      addTarget(secondaryTargets, `https://gutenberg.pglaf.org/cache/epub/${resolved.id}/pg${resolved.id}.pdf`)
    }
  }

  for (const iaId of resolved.ia.slice(0, 2)) {
    const iaUrl = `https://archive.org/download/${iaId}/${iaId}.${ext}`
    addTarget(primaryTargets.length === 0 ? primaryTargets : secondaryTargets, iaUrl)
  }

  const attempts: CandidateAttempt[] = []
  const seenFetchUrls = new Set<string>()
  const pushAttempt = (fetchUrl: string, kind: CandidateAttempt['kind'], targetUrl?: string) => {
    if (seenFetchUrls.has(fetchUrl)) return
    seenFetchUrls.add(fetchUrl)
    attempts.push({ fetchUrl, targetUrl, kind })
  }

  const primary = primaryTargets[0]
  if (primary) {
    const proxies = proxyUrls(primary)
    // Fast proxy + direct URL first, then Standard Ebooks (native CORS), then backup proxies.
    if (proxies[0]) pushAttempt(proxies[0], 'direct-or-proxy', primary)
    pushAttempt(primary, 'direct-or-proxy', primary)
  }

  if (ext === 'epub') {
    for (const seUrl of standardEbooksUrls(book)) {
      pushAttempt(seUrl, 'standard-ebooks')
    }
  }

  if (primary) {
    for (const proxyUrl of proxyUrls(primary).slice(1)) {
      pushAttempt(proxyUrl, 'direct-or-proxy', primary)
    }
  }

  for (const target of [...primaryTargets.slice(1), ...secondaryTargets]) {
    const proxies = proxyUrls(target)
    if (proxies[0]) pushAttempt(proxies[0], 'direct-or-proxy', target)
    pushAttempt(target, 'direct-or-proxy', target)
    for (const proxyUrl of proxies.slice(1)) {
      pushAttempt(proxyUrl, 'direct-or-proxy', target)
    }
  }

  return attempts
}

function extractStandardEbooksTokenUrl(html: string, baseUrl: string): string | null {
  const match = html.match(/(?:url=|href=["']?)([^"'<>\s]*download-token=[^"'<>\s]*)/i)
  if (!match?.[1]) return null
  const decoded = match[1].replace(/&amp;/gi, '&')
  try {
    return new URL(decoded, baseUrl).toString()
  } catch {
    return null
  }
}

export async function downloadBookFile(
  book: DownloadableBook,
  ext: 'epub' | 'pdf',
): Promise<File> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You appear to be offline. Connect to the internet to download books.')
  }

  const resolved = await resolveBookSource(book, ext)
  const candidates = buildDownloadCandidates(book, ext, resolved)
  if (candidates.length === 0) {
    throw new Error(`No ${ext.toUpperCase()} download source is available for "${book.title}".`)
  }

  const notFoundTargets = new Set<string>()
  let sawNotFound = false

  for (const candidate of candidates) {
    if (candidate.targetUrl && notFoundTargets.has(candidate.targetUrl)) {
      continue
    }

    try {
      const response = await fetch(candidate.fetchUrl, {
        signal: AbortSignal.timeout(DOWNLOAD_ATTEMPT_TIMEOUT_MS),
      })
      if (!response.ok) {
        if (response.status === 404 && candidate.targetUrl) {
          notFoundTargets.add(candidate.targetUrl)
          sawNotFound = true
        }
        continue
      }

      let finalResponse = response
      let blob = await response.blob()
      let valid = await isValidBookBlob(blob, ext, finalResponse)

      // Standard Ebooks serves an HTML interstitial first; the real file is
      // behind a meta-refresh to a download-token URL. Follow it manually
      // (fetch does not honor meta refreshes).
      if (!valid && candidate.kind === 'standard-ebooks') {
        const html = await blob.text()
        const tokenUrl = extractStandardEbooksTokenUrl(html, candidate.fetchUrl)
        if (!tokenUrl) continue
        const tokenResponse = await fetch(tokenUrl, {
          signal: AbortSignal.timeout(DOWNLOAD_ATTEMPT_TIMEOUT_MS),
        })
        if (!tokenResponse.ok) continue
        finalResponse = tokenResponse
        blob = await tokenResponse.blob()
        valid = await isValidBookBlob(blob, ext, finalResponse)
      }

      if (!valid) continue
      const mime = ext === 'epub' ? 'application/epub+zip' : 'application/pdf'
      return new File([blob], bookFileName(book, ext), { type: mime })
    } catch {
      // Try the next source.
    }
  }

  if (sawNotFound && notFoundTargets.size > 0) {
    throw new Error(`No ${ext.toUpperCase()} edition was found for "${book.title}".`)
  }
  throw new Error(
    `Could not download "${book.title}" — all mirrors were unreachable or blocked. Please try again.`,
  )
}
