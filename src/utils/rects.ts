import type { HighlightRect } from '../types'

export interface ClientRectLike {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Convert viewport (client) rectangles into page-normalized rectangles
 * (fractions of the page container). Highlights stored this way stay
 * aligned with the text at any zoom level.
 */
export function toNormalizedRects(
  rects: Iterable<ClientRectLike>,
  container: ClientRectLike,
): HighlightRect[] {
  if (container.width === 0 || container.height === 0) return []
  const normalized: HighlightRect[] = []
  for (const rect of rects) {
    if (rect.width === 0 || rect.height === 0) continue
    normalized.push({
      x: (rect.left - container.left) / container.width,
      y: (rect.top - container.top) / container.height,
      width: rect.width / container.width,
      height: rect.height / container.height,
    })
  }
  return normalized
}
