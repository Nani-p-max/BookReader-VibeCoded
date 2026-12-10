/**
 * Fetches a real book cover from the internet (Google Books, then Open
 * Library) by title/author, for use on the 3D shelf. Called when a book is
 * first imported (and on demand from the shelf for older books).
 *
 * Returns a small JPEG data URL when the image can be drawn to a canvas,
 * otherwise the remote HTTPS URL (still displayable in an <img>), or
 * undefined when nothing suitable was found.
 */

const FETCH_TIMEOUT_MS = 6000

function fetchWithTimeout(url: string): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
}

function upgradeToHttps(url: string): string {
  return url.startsWith('http://') ? `https://${url.slice('http://'.length)}` : url
}

/**
 * Google Books thumbnails are tiny (~128px). Their image URLs accept a
 * `zoom` parameter: zoom=1 yields a medium (~512px+) image instead of the
 * 128px thumbnail at zoom=5, and `edge=curl` just adds a page-curl shadow.
 */
export function upgradeGoogleThumbnail(url: string): string {
  let upgraded = upgradeToHttps(url)
  try {
    const parsed = new URL(upgraded)
    parsed.searchParams.delete('edge')
    parsed.searchParams.set('zoom', '1')
    upgraded = parsed.toString()
  } catch {
    // Leave the URL as-is if it cannot be parsed.
  }
  return upgraded
}

async function imageUrlToDataUrl(url: string, maxWidth = 960): Promise<string | undefined> {
  if (typeof document === 'undefined') return undefined
  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('cover image timeout')), FETCH_TIMEOUT_MS)
      img.onload = () => {
        window.clearTimeout(timer)
        resolve()
      }
      img.onerror = () => {
        window.clearTimeout(timer)
        reject(new Error('cover image load failed'))
      }
      img.src = url
    })
    if (!img.naturalWidth) return undefined
    const scale = Math.min(1, maxWidth / img.naturalWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) return undefined
    context.drawImage(img, 0, 0, canvas.width, canvas.height)
    // Throws if the image tainted the canvas (no CORS headers) — caller
    // then falls back to the remote URL.
    return canvas.toDataURL('image/jpeg', 0.85)
  } catch {
    return undefined
  }
}

async function coverFromGoogleBooks(title: string, author?: string): Promise<string | undefined> {
  const query = [title, author].filter(Boolean).join(' ')
  const response = await fetchWithTimeout(
    `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=5`,
  )
  if (!response.ok) return undefined
  const data = (await response.json()) as {
    items?: {
      volumeInfo?: {
        imageLinks?: {
          thumbnail?: string
          smallThumbnail?: string
          small?: string
          medium?: string
          large?: string
          extraLarge?: string
        }
      }
    }[]
  }
  for (const item of data.items ?? []) {
    const links = item.volumeInfo?.imageLinks
    const link = links?.extraLarge ?? links?.large ?? links?.medium ?? links?.small ?? links?.thumbnail ?? links?.smallThumbnail
    if (!link) continue
    const url = upgradeGoogleThumbnail(link)
    return (await imageUrlToDataUrl(url)) ?? url
  }
  return undefined
}

async function coverFromOpenLibrary(title: string, author?: string): Promise<string | undefined> {
  const params = new URLSearchParams({ title, limit: '5', fields: 'cover_i' })
  if (author) params.set('author', author)
  const response = await fetchWithTimeout(`https://openlibrary.org/search.json?${params.toString()}`)
  if (!response.ok) return undefined
  const data = (await response.json()) as { docs?: { cover_i?: number }[] }
  for (const doc of data.docs ?? []) {
    if (!doc.cover_i) continue
    const url = `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
    return (await imageUrlToDataUrl(url)) ?? url
  }
  return undefined
}

export async function fetchOnlineCover(
  title: string,
  author?: string,
): Promise<string | undefined> {
  const cleanTitle = title.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!cleanTitle) return undefined

  try {
    const googleCover = await coverFromGoogleBooks(cleanTitle, author)
    if (googleCover) return googleCover
  } catch {
    // Fall through to Open Library.
  }

  try {
    return await coverFromOpenLibrary(cleanTitle, author)
  } catch {
    return undefined
  }
}
