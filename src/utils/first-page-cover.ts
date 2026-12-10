import type { BookFormat } from '../types'

/**
 * Last-resort cover generation: render the book's first page as a cover
 * image (used when no cover can be found on the internet and the file
 * itself has no embedded cover).
 *
 * - PDF: renders page 1 with pdf.js (same as import-time cover).
 * - EPUB/DOCX: draws the first chapter's opening text onto a paper page.
 */

export function extractTextFromHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/** Greedy word-wrap into lines of at most `maxChars` characters. */
export function wrapTextLines(text: string, maxChars: number): string[] {
  const words = text.split(' ').filter(Boolean)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    if (current && current.length + 1 + word.length > maxChars) {
      lines.push(current)
      current = word
    } else {
      current = current ? `${current} ${word}` : word
    }
    // Very long words (URLs etc.) get hard-wrapped.
    while (current.length > maxChars) {
      lines.push(current.slice(0, maxChars))
      current = current.slice(maxChars)
    }
  }
  if (current) lines.push(current)
  return lines
}

function drawFirstPageCanvas(title: string, bodyText: string): string | undefined {
  if (typeof document === 'undefined') return undefined
  try {
    // Draw at 2x (720x1080) so the generated page stays crisp on the shelf.
    const width = 360
    const height = 540
    const canvas = document.createElement('canvas')
    canvas.width = width * 2
    canvas.height = height * 2
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.scale(2, 2)

    // Paper
    ctx.fillStyle = '#fffdf4'
    ctx.fillRect(0, 0, width, height)
    ctx.strokeStyle = 'rgba(32,26,21,0.55)'
    ctx.lineWidth = 3
    ctx.strokeRect(6, 6, width - 12, height - 12)

    const margin = 38
    let y = margin + 26

    // Title (up to 3 lines, app UI font)
    ctx.fillStyle = '#201a15'
    ctx.font = "700 25px 'Inter Variable', Inter, ui-sans-serif, sans-serif"
    ctx.textBaseline = 'top'
    const titleLines = wrapTextLines(title, 24).slice(0, 3)
    for (const line of titleLines) {
      ctx.fillText(line, margin, y)
      y += 30
    }

    // Rule
    y += 6
    ctx.fillStyle = '#9a3b12'
    ctx.fillRect(margin, y, 64, 4)
    y += 22

    // Body text from the first page/chapter
    ctx.fillStyle = '#3a342c'
    ctx.font = "15px 'Inter Variable', Inter, ui-sans-serif, sans-serif"
    const bodyLines = wrapTextLines(bodyText, 38)
    const maxLines = 20
    for (let i = 0; i < Math.min(bodyLines.length, maxLines); i++) {
      let line = bodyLines[i] as string
      if (i === maxLines - 1 && bodyLines.length > maxLines) line = `${line}…`
      ctx.fillText(line, margin, y)
      y += 23
      if (y > height - margin - 30) break
    }

    // Page number
    ctx.fillStyle = '#776857'
    ctx.font = "13px 'Inter Variable', Inter, ui-sans-serif, sans-serif"
    ctx.textAlign = 'center'
    ctx.fillText('1', width / 2, height - 34)
    ctx.textAlign = 'left'

    return canvas.toDataURL('image/jpeg', 0.82)
  } catch {
    return undefined
  }
}

export async function generateFirstPageCover(
  blob: Blob,
  format: BookFormat,
  fallbackTitle: string,
): Promise<string | undefined> {
  try {
    if (format === 'pdf') {
      const { getPdfInfo } = await import('./pdf-info')
      const info = await getPdfInfo(await blob.arrayBuffer())
      return info.coverDataUrl
    }

    if (format === 'epub') {
      const { parseEpub } = await import('./epub')
      const parsed = await parseEpub(blob)
      for (const url of parsed.objectUrls) URL.revokeObjectURL(url)
      const first = parsed.chapters[0]
      if (!first) return undefined
      return drawFirstPageCanvas(
        parsed.title ?? first.title ?? fallbackTitle,
        extractTextFromHtml(first.html),
      )
    }

    // docx
    const { parseDocx } = await import('./docx')
    const parsed = await parseDocx(blob, fallbackTitle)
    const first = parsed.chapters[0]
    if (!first) return undefined
    return drawFirstPageCanvas(
      parsed.firstHeading ?? first.title ?? fallbackTitle,
      extractTextFromHtml(first.html),
    )
  } catch {
    return undefined
  }
}
