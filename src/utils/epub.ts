import { strFromU8, unzipSync } from 'fflate'
import { extractHeadingTitle, sanitizeHtmlFragment, type TextChapter } from './html'

export interface ParsedTextBook {
  title?: string
  author?: string
  coverDataUrl?: string
  chapters: TextChapter[]
  /** Blob URLs created for chapter images; revoke on unmount/discard. */
  objectUrls: string[]
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  bmp: 'image/bmp',
}

function normalizePath(path: string): string {
  const parts: string[] = []
  for (const segment of path.replace(/\\/g, '/').split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') parts.pop()
    else parts.push(segment)
  }
  return parts.join('/')
}

function resolvePath(baseFile: string, relative: string): string {
  const clean = relative.split('#')[0]?.split('?')[0] ?? ''
  let decoded = clean
  try {
    decoded = decodeURIComponent(clean)
  } catch {
    // Keep the raw path if it is not valid URI encoding.
  }
  if (decoded.startsWith('/')) return normalizePath(decoded)
  const dir = baseFile.includes('/') ? baseFile.slice(0, baseFile.lastIndexOf('/')) : ''
  return normalizePath(dir ? `${dir}/${decoded}` : decoded)
}

function elementsByLocalName(doc: Document, name: string): Element[] {
  return Array.from(doc.getElementsByTagName('*')).filter(
    (el) => el.localName.toLowerCase() === name.toLowerCase(),
  )
}

function firstTextByLocalName(doc: Document, name: string): string | undefined {
  const el = elementsByLocalName(doc, name)[0]
  const text = el?.textContent?.replace(/\s+/g, ' ').trim()
  return text ? text : undefined
}

function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, 'text/xml')
}

async function imageUrlToDataUrl(url: string, maxWidth = 240): Promise<string | undefined> {
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('image load failed'))
      img.src = url
    })
    const scale = Math.min(1, maxWidth / img.naturalWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) return undefined
    context.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.7)
  } catch {
    return undefined
  }
}

/**
 * Parses an EPUB file (zip) into sanitized, sequentially scrollable
 * chapters: container → OPF manifest/spine → nav titles → chapter HTML
 * with local images rewritten to blob URLs.
 */
export async function parseEpub(blob: Blob): Promise<ParsedTextBook> {
  const data = new Uint8Array(await blob.arrayBuffer())
  const rawFiles = unzipSync(data)
  const files = new Map<string, Uint8Array>()
  for (const [name, bytes] of Object.entries(rawFiles)) {
    files.set(normalizePath(name), bytes)
  }

  const containerBytes = files.get('META-INF/container.xml')
  if (!containerBytes) throw new Error('EPUB container.xml not found')
  const containerDoc = parseXml(strFromU8(containerBytes))
  const rootFilePath = elementsByLocalName(containerDoc, 'rootfile')[0]?.getAttribute('full-path')
  if (!rootFilePath) throw new Error('EPUB rootfile not declared')
  const opfPath = normalizePath(rootFilePath)

  const opfBytes = files.get(opfPath)
  if (!opfBytes) throw new Error('EPUB package document not found')
  const opfDoc = parseXml(strFromU8(opfBytes))

  const title = firstTextByLocalName(opfDoc, 'title')
  const author = firstTextByLocalName(opfDoc, 'creator')

  interface ManifestItem {
    href: string
    mediaType: string
    properties: string
  }
  const manifest = new Map<string, ManifestItem>()
  let coverHref: string | undefined
  let navHref: string | undefined
  for (const item of elementsByLocalName(opfDoc, 'item')) {
    const id = item.getAttribute('id') ?? ''
    const href = item.getAttribute('href') ?? ''
    const mediaType = item.getAttribute('media-type') ?? ''
    const properties = item.getAttribute('properties') ?? ''
    if (id && href) manifest.set(id, { href, mediaType, properties })
    if (properties.split(/\s+/).includes('cover')) coverHref = href
    if (properties.split(/\s+/).includes('nav')) navHref = href
  }

  const objectUrls: string[] = []
  const urlCache = new Map<string, string>()
  const mimeByPath = new Map<string, string>()
  for (const item of manifest.values()) {
    if (item.mediaType) mimeByPath.set(resolvePath(opfPath, item.href), item.mediaType)
  }

  const makeObjectUrl = (path: string, track = true): string | null => {
    const cached = urlCache.get(path)
    if (cached) return cached
    const bytes = files.get(path)
    if (!bytes) return null
    const extension = path.split('.').pop()?.toLowerCase() ?? ''
    const mime = MIME_BY_EXTENSION[extension] ?? mimeByPath.get(path)
    if (!mime || typeof URL.createObjectURL !== 'function') return null
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }))
    if (track) {
      urlCache.set(path, url)
      objectUrls.push(url)
    }
    return url
  }

  // Nav titles keyed by resolved chapter file path.
  const navTitles = new Map<string, string>()
  if (navHref) {
    const navPath = resolvePath(opfPath, navHref)
    const navBytes = files.get(navPath)
    if (navBytes) {
      const navDoc = new DOMParser().parseFromString(strFromU8(navBytes), 'text/html')
      for (const anchor of Array.from(navDoc.querySelectorAll('a[href]'))) {
        const href = anchor.getAttribute('href') ?? ''
        const text = anchor.textContent?.replace(/\s+/g, ' ').trim()
        if (!href || !text) continue
        const resolved = resolvePath(navPath, href)
        if (!navTitles.has(resolved)) navTitles.set(resolved, text.slice(0, 120))
      }
    }
  }

  const spineIds = elementsByLocalName(opfDoc, 'itemref')
    .map((el) => el.getAttribute('idref') ?? '')
    .filter(Boolean)

  const chapters: TextChapter[] = []
  try {
    for (const idref of spineIds) {
      const item = manifest.get(idref)
      if (!item) continue
      if (!/(xhtml|html)/i.test(item.mediaType) && !/\.(x?html?)$/i.test(item.href)) continue
      const chapterPath = resolvePath(opfPath, item.href)
      const bytes = files.get(chapterPath)
      if (!bytes) continue
      const rawHtml = strFromU8(bytes)
      const chapterTitle =
        navTitles.get(chapterPath) ??
        extractHeadingTitle(rawHtml) ??
        `Chapter ${chapters.length + 1}`
      const html = sanitizeHtmlFragment(rawHtml, (src) => {
        if (/^(data|blob|https?):/i.test(src)) return src
        return makeObjectUrl(resolvePath(chapterPath, src))
      })
      if (html.trim()) chapters.push({ title: chapterTitle, html })
    }

    if (chapters.length === 0) throw new Error('No readable chapters found in this EPUB')

    let coverDataUrl: string | undefined
    if (coverHref) {
      const coverPath = resolvePath(opfPath, coverHref)
      const existingUrl = urlCache.get(coverPath)
      const coverUrl = existingUrl ?? makeObjectUrl(coverPath, false)
      if (coverUrl) {
        try {
          coverDataUrl = await imageUrlToDataUrl(coverUrl)
        } finally {
          if (!existingUrl) URL.revokeObjectURL(coverUrl)
        }
      }
    }

    return { title, author, coverDataUrl, chapters, objectUrls }
  } catch (err) {
    for (const url of objectUrls) URL.revokeObjectURL(url)
    throw err
  }
}
