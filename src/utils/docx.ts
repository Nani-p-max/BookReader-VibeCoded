import * as mammoth from 'mammoth'
import { sanitizeHtmlFragment, type TextChapter } from './html'

export interface ParsedDocx {
  /** Title of the first heading, when the document has one */
  firstHeading?: string
  chapters: TextChapter[]
}

/**
 * Converts a .docx file to sanitized HTML via Mammoth and splits it into
 * chapters at h1/h2 headings so DOCX books get the same continuous-scroll,
 * TOC, and text-anchor treatment as EPUBs.
 */
export async function parseDocx(blob: Blob, fallbackTitle: string): Promise<ParsedDocx> {
  const arrayBuffer = await blob.arrayBuffer()
  // Pass both forms: Mammoth's browser build reads `arrayBuffer`, its Node
  // build reads `buffer` (this also keeps tests working outside a browser).
  const { value } = await mammoth.convertToHtml({ arrayBuffer, buffer: new Uint8Array(arrayBuffer) })
  const sanitized = sanitizeHtmlFragment(value)

  const doc = new DOMParser().parseFromString(sanitized, 'text/html')
  const chapters: TextChapter[] = []
  let currentTitle = fallbackTitle || 'Document'
  let currentNode = doc.createElement('div')

  const flush = () => {
    const html = currentNode.innerHTML.trim()
    if (html) chapters.push({ title: currentTitle, html })
    currentNode = doc.createElement('div')
  }

  for (const node of Array.from(doc.body.childNodes)) {
    const element = node as Element
    const isHeading =
      node.nodeType === 1 && (element.tagName === 'H1' || element.tagName === 'H2')
    if (isHeading) {
      flush()
      currentTitle = element.textContent?.replace(/\s+/g, ' ').trim() || currentTitle
    }
    currentNode.appendChild(node.cloneNode(true))
  }
  flush()

  if (chapters.length === 0) {
    chapters.push({ title: fallbackTitle || 'Document', html: sanitized })
  }

  const firstHeading =
    chapters.length > 1 || (chapters[0] && chapters[0].title !== fallbackTitle)
      ? chapters[0]?.title
      : undefined

  return { firstHeading, chapters }
}
