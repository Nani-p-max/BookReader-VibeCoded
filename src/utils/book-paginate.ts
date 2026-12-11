export interface BookPaginateOptions {
  width: number
  height: number
  fontSize: number
}

/**
 * Splits a paragraph's text into complete sentences so page breaks never cut
 * mid-sentence when paginating EPUB/DOCX chapters into physical book pages.
 */
export function splitIntoSentences(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return []
  const parts = normalized.split(/(?<=[.!?]["'”’)\]]*)\s+/)
  return parts.filter(Boolean)
}

/**
 * Paginates a chapter's sanitized HTML into discrete page HTML strings that
 * fit cleanly within `opts.width x opts.height` at `opts.fontSize`, breaking
 * only between blocks or on complete sentence boundaries.
 */
export function paginateChapterHtml(
  html: string,
  title: string | undefined,
  opts: BookPaginateOptions,
): string[] {
  if (typeof document === 'undefined' || opts.width <= 0 || opts.height <= 0) {
    return [title ? `<h2>${escapeHtml(title)}</h2>${html}` : html]
  }

  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const queue: HTMLElement[] = []

  if (title) {
    const h2 = parsed.createElement('h2')
    h2.textContent = title
    queue.push(h2)
  }

  for (const node of Array.from(parsed.body.childNodes)) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      queue.push(node as HTMLElement)
    } else if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
      const p = parsed.createElement('p')
      p.textContent = node.textContent.trim()
      queue.push(p)
    }
  }

  if (queue.length === 0) return ['']

  const measureEl = document.createElement('div')
  measureEl.className = 'book-focus-leaf'
  measureEl.style.position = 'fixed'
  measureEl.style.left = '-99999px'
  measureEl.style.top = '0'
  measureEl.style.visibility = 'hidden'
  measureEl.style.pointerEvents = 'none'
  measureEl.style.width = `${opts.width}px`
  measureEl.style.height = 'auto'
  measureEl.style.fontSize = `${opts.fontSize}px`
  measureEl.style.lineHeight = '1.72'
  measureEl.style.fontFamily =
    "Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', serif"
  measureEl.style.textAlign = 'justify'
  document.body.appendChild(measureEl)

  const pages: string[] = []
  const maxH = opts.height

  try {
    while (queue.length > 0) {
      const block = queue.shift()!
      const clone = block.cloneNode(true) as HTMLElement
      measureEl.appendChild(clone)

      if (measureEl.scrollHeight <= maxH) {
        continue
      }

      measureEl.removeChild(clone)

      // If this is a plain-text paragraph, split at complete sentence boundaries.
      if (block.tagName === 'P' && block.children.length === 0) {
        const sentences = splitIntoSentences(block.textContent ?? '')
        if (sentences.length > 1) {
          let lo = 1
          let hi = sentences.length - 1
          let best = 0
          const testP = document.createElement('p')
          measureEl.appendChild(testP)
          while (lo <= hi) {
            const mid = (lo + hi) >> 1
            testP.textContent = sentences.slice(0, mid).join(' ')
            if (measureEl.scrollHeight <= maxH) {
              best = mid
              lo = mid + 1
            } else {
              hi = mid - 1
            }
          }
          measureEl.removeChild(testP)

          if (best > 0) {
            const headP = parsed.createElement('p')
            headP.textContent = sentences.slice(0, best).join(' ')
            measureEl.appendChild(headP)
            pages.push(measureEl.innerHTML)
            measureEl.innerHTML = ''

            const tailP = parsed.createElement('p')
            tailP.textContent = sentences.slice(best).join(' ')
            queue.unshift(tailP)
            continue
          }
        }
      }

      if (measureEl.childNodes.length > 0) {
        pages.push(measureEl.innerHTML)
        measureEl.innerHTML = ''
        queue.unshift(block)
      } else {
        // Single block taller than one page: keep it so pagination always advances.
        measureEl.appendChild(clone)
        pages.push(measureEl.innerHTML)
        measureEl.innerHTML = ''
      }
    }

    if (measureEl.innerHTML.trim()) {
      pages.push(measureEl.innerHTML)
    }
  } finally {
    measureEl.remove()
  }

  return pages.length > 0 ? pages : ['']
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
