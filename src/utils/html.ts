import DOMPurify from 'dompurify'

export interface TextChapter {
  title: string
  /** Sanitized HTML for this chapter/section */
  html: string
}

const REMOVE_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'FORM',
  'INPUT',
  'BUTTON',
  'SELECT',
  'TEXTAREA',
  'VIDEO',
  'AUDIO',
  'SOURCE',
  'TRACK',
  'LINK',
  'META',
  'BASE',
  'NOSCRIPT',
])

/**
 * Parses untrusted chapter HTML (EPUB XHTML / DOCX conversion output) and
 * returns a safe fragment: scripts, styles, event handlers, inline styles,
 * and interactive/media elements are stripped, links are neutralized, and
 * image `src`s are passed through `resolveSrc` (used to rewrite EPUB-local
 * resources to blob URLs). Remote/data image URLs pass through unchanged
 * when no resolver is supplied.
 */
export function sanitizeHtmlFragment(
  html: string,
  resolveSrc?: (src: string) => string | null,
): string {
  // Layer 1: DOMPurify (battle-tested XSS filtering). Layer 2: our own
  // walk below, which also strips inline styles/links and rewrites images.
  const cleaned = DOMPurify.sanitize(html, {
    FORBID_TAGS: [...REMOVE_TAGS].map((t) => t.toLowerCase()),
    FORBID_ATTR: ['style', 'srcdoc', 'formaction'],
  })
  const doc = new DOMParser().parseFromString(cleaned, 'text/html')

  for (const el of Array.from(doc.querySelectorAll('*'))) {
    if (REMOVE_TAGS.has(el.tagName)) {
      el.remove()
      continue
    }

    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (
        name.startsWith('on') ||
        name === 'style' ||
        name === 'srcdoc' ||
        name === 'formaction' ||
        (name === 'href' && el.tagName === 'A') ||
        name === 'srcset'
      ) {
        el.removeAttribute(attr.name)
        continue
      }
      if ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(attr.value)) {
        el.removeAttribute(attr.name)
      }
    }

    if (el.tagName === 'IMG') {
      const src = el.getAttribute('src')?.trim() ?? ''
      if (!src) continue
      if (src.startsWith('data:') || src.startsWith('blob:')) continue
      if (/^https?:\/\//i.test(src)) continue
      const resolved = resolveSrc?.(src)
      if (resolved) {
        el.setAttribute('src', resolved)
      } else if (src && !/^https?:\/\//i.test(src)) {
        // Local resource we could not resolve (e.g. missing EPUB file):
        // drop the broken image rather than pointing at a 404 in the app.
        el.removeAttribute('src')
      }
    }
  }

  return doc.body.innerHTML
}

/** First non-empty heading (h1/h2) or <title> text in an HTML fragment. */
export function extractHeadingTitle(html: string): string | undefined {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const heading = doc.querySelector('h1, h2')
  const text = (heading?.textContent ?? doc.title ?? '').replace(/\s+/g, ' ').trim()
  return text ? text.slice(0, 120) : undefined
}
