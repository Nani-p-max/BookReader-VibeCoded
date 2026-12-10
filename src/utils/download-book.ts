/**
 * Downloads a public-domain ebook file in the browser so it can be imported
 * straight onto the shelf.
 *
 * Sources, in order:
 *  1. Project Gutenberg file (direct fetch will usually be CORS-blocked,
 *     but works wherever the mirror allows it)
 *  2. Standard Ebooks (their download endpoints send
 *     `Access-Control-Allow-Origin: *`, so they work from the browser;
 *     the slug is guessed from the Gutendex title/author)
 *  3. Public CORS proxies as a last resort
 *
 * Every candidate response is validated by magic bytes (PK for EPUB,
 * %PDF for PDF) before being accepted.
 */

export interface DownloadableBook {
  id: number
  title: string
  authors: string[]
  epubUrl?: string
  pdfUrl?: string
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
    return slugify(`${rest} ${last}`)
  }
  return slugify(name)
}

/** Strips subtitle for slug purposes: "Pride and Prejudice: A Novel" -> "pride-and-prejudice" */
export function titleSlug(title: string): string {
  return slugify(title.split(':')[0] ?? title)
}

/** "Mary Wollstonecraft Shelley" -> also "mary-shelley" */
export function authorSlugVariants(name: string): string[] {
  const full = authorSlug(name)
  const parts = name.includes(',')
    ? [...(name.split(',')[1]?.trim().split(/\s+/) ?? []), name.split(',')[0]?.trim() ?? '']
    : name.trim().split(/\s+/)
  const first = parts[0] ?? ''
  const last = parts[parts.length - 1] ?? ''
  const short = slugify(`${first} ${last}`)
  return [...new Set([full, short].filter(Boolean))]
}

/** Title slug guesses: full title, pre-subtitle, and first two words. */
export function titleSlugVariants(title: string): string[] {
  const beforeColon = title.split(':')[0] ?? title
  const beforeSemicolon = title.split(';')[0] ?? title
  const firstTwo = beforeColon.trim().split(/\s+/).slice(0, 2).join(' ')
  return [...new Set([slugify(beforeColon), slugify(beforeSemicolon), slugify(firstTwo)].filter((s) => s.length > 1))]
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

function proxyUrls(targetUrl: string): string[] {
  const encoded = encodeURIComponent(targetUrl)
  return [
    // corsfix is first: verified fast and reliable from the browser for
    // Gutenberg files (the others are slower fallbacks).
    `https://proxy.corsfix.com/?${targetUrl}`,
    `https://api.allorigins.win/raw?url=${encoded}`,
    `https://api.codetabs.com/v1/proxy?quest=${targetUrl}`,
    `https://corsproxy.io/?url=${encoded}`,
  ]
}

async function blobMagic(blob: Blob): Promise<string> {
  const buf = await blob.slice(0, 5).arrayBuffer()
  return new TextDecoder().decode(buf)
}

function isValidBookBlob(blob: Blob, ext: 'epub' | 'pdf', magic: string): boolean {
  if (blob.size < 10_000) return false
  return ext === 'epub' ? magic.startsWith('PK') : magic.startsWith('%PDF')
}

/** Resolves a Gutenberg ID/format URL for books that only have title/author (e.g. Open Library results). */
async function resolveGutenbergSource(
  book: DownloadableBook,
  ext: 'epub' | 'pdf',
): Promise<{ id: number; url?: string }> {
  if (book.id > 0) return { id: book.id, url: ext === 'epub' ? book.epubUrl : book.pdfUrl }
  try {
    const response = await fetch(
      `https://gutendex.com/books/?search=${encodeURIComponent(book.title)}`,
      { signal: AbortSignal.timeout(25_000) },
    )
    if (!response.ok) throw new Error('gutendex search failed')
    const data = (await response.json()) as {
      results?: { id: number; formats: Record<string, string> }[]
    }
    const match = (data.results ?? []).find((b) =>
      Object.keys(b.formats).some((k) => (ext === 'epub' ? k.startsWith('text/epub') : k.startsWith('application/pdf'))),
    ) ?? data.results?.[0]
    if (!match) return { id: 0 }
    const key = Object.keys(match.formats).find((k) =>
      ext === 'epub' ? k.startsWith('text/epub') : k.startsWith('application/pdf'),
    )
    return { id: match.id, url: key ? match.formats[key] : undefined }
  } catch {
    return { id: 0 }
  }
}

export async function downloadBookFile(
  book: DownloadableBook,
  ext: 'epub' | 'pdf',
): Promise<File> {
  const resolved = await resolveGutenbergSource(book, ext)
  const gutenbergUrl =
    ext === 'epub'
      ? // Prefer the compact no-images EPUB over any images variant.
        (resolved.id > 0
          ? `https://www.gutenberg.org/cache/epub/${resolved.id}/pg${resolved.id}.epub`
          : (resolved.url ?? null))
      : (resolved.url ?? (resolved.id > 0 ? `https://www.gutenberg.org/cache/epub/${resolved.id}/pg${resolved.id}.pdf` : null))

  const candidates: string[] = []
  if (gutenbergUrl) {
    // Fastest reliable path first (corsfix proxy), then the direct URL
    // (usually CORS-blocked in browsers), then Standard Ebooks, then the
    // remaining proxies.
    candidates.push(`https://proxy.corsfix.com/?${gutenbergUrl}`, gutenbergUrl)
  }
  if (ext === 'epub') candidates.push(...standardEbooksUrls(book))
  if (gutenbergUrl) candidates.push(...proxyUrls(gutenbergUrl).slice(1))

  for (const url of candidates) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) continue
      let blob = await response.blob()
      let magic = await blobMagic(blob)

      // Standard Ebooks serves an HTML interstitial first; the real file is
      // behind a meta-refresh to a download-token URL. Follow it manually
      // (fetch does not honor meta refreshes).
      if (!isValidBookBlob(blob, ext, magic) && url.includes('standardebooks.org')) {
        const html = await blob.text()
        const match = html.match(/(?:url=|href=")([^"']*download-token=[^"']*)/)
        if (!match?.[1]) continue
        const tokenUrl = new URL(match[1], url).toString()
        const tokenResponse = await fetch(tokenUrl, { signal: AbortSignal.timeout(30_000) })
        if (!tokenResponse.ok) continue
        blob = await tokenResponse.blob()
        magic = await blobMagic(blob)
      }

      if (!isValidBookBlob(blob, ext, magic)) continue
      const mime = ext === 'epub' ? 'application/epub+zip' : 'application/pdf'
      return new File([blob], `${titleSlug(book.title) || book.id}.${ext}`, { type: mime })
    } catch {
      // Try the next source.
    }
  }
  throw new Error('All download sources failed for this book.')
}
