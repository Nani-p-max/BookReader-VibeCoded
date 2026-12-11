export interface CaretPoint {
  node: Text
  offset: number
}

/** Resolves a viewport point to a text caret inside `container`, if any. */
export function getCaretAtPoint(
  clientX: number,
  clientY: number,
  container: HTMLElement,
): CaretPoint | null {
  let node: Node | null = null
  let offset = 0

  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  const range = doc.caretRangeFromPoint?.(clientX, clientY)
  if (range) {
    node = range.startContainer
    offset = range.startOffset
  } else {
    const pos = document.caretPositionFromPoint?.(clientX, clientY)
    if (pos) {
      node = pos.offsetNode
      offset = pos.offset
    }
  }
  if (!node || !container.contains(node)) return null

  // Element nodes: descend to the text child at the offset.
  let current: Node | null = node
  while (current && current.nodeType !== Node.TEXT_NODE) {
    const childIndex = offset
    const child: Node | undefined =
      current.childNodes[childIndex] ?? current.childNodes[current.childNodes.length - 1]
    if (!child) return null
    if (childIndex >= current.childNodes.length) {
      // Caret was past the last child: land at that child's end, not its start.
      offset =
        child.nodeType === Node.TEXT_NODE
          ? (child.textContent?.length ?? 0)
          : child.childNodes.length
    } else {
      offset = 0
    }
    current = child
  }
  if (!current || current.nodeType !== Node.TEXT_NODE) return null
  return { node: current as Text, offset }
}

const isWordChar = (ch: string) => /[-\p{L}\p{N}'’]/u.test(ch)

/** Expands a caret to the word boundaries within its text node. */
export function expandToWordRange(point: CaretPoint): Range | null {
  const text = point.node.textContent ?? ''
  if (!text) return null
  let i = Math.min(point.offset, text.length)
  if (i >= text.length || !isWordChar(text[i] ?? '')) {
    if (i > 0 && isWordChar(text[i - 1] ?? '')) i--
    else return null
  }
  let start = i
  while (start > 0 && isWordChar(text[start - 1] ?? '')) start--
  let end = i
  while (end < text.length && isWordChar(text[end] ?? '')) end++
  if (start === end) return null
  const range = document.createRange()
  range.setStart(point.node, start)
  range.setEnd(point.node, end)
  return range
}

/** Builds the DOM range between two carets, in document order. */
export function rangeBetween(a: CaretPoint, b: CaretPoint): Range | null {
  let start: CaretPoint
  let end: CaretPoint
  if (a.node === b.node) {
    start = a.offset <= b.offset ? a : b
    end = a.offset <= b.offset ? b : a
  } else if (a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING) {
    start = a
    end = b
  } else {
    start = b
    end = a
  }
  if (start.node === end.node && start.offset === end.offset) return null
  try {
    const range = document.createRange()
    range.setStart(start.node, start.offset)
    range.setEnd(end.node, end.offset)
    return range
  } catch {
    return null
  }
}

/**
 * Finds the word at a viewport point using caret APIs — the touch
 * equivalent of a mouse double-click (mobile browsers have no dblclick
 * on text selection handles, and double-tap often zooms instead).
 */
export interface WordAtPoint {
  word: string
  node: Text
  rect: { left: number; top: number; right: number; bottom: number }
}

export function getWordAtPoint(
  clientX: number,
  clientY: number,
  container: HTMLElement,
): WordAtPoint | null {
  const caret = getCaretAtPoint(clientX, clientY, container)
  if (!caret) return null
  const range = expandToWordRange(caret)
  if (!range) return null
  const word = range.toString().replace(/^['’-]+|['’-]+$/g, '')
  if (!word) return null
  const r = range.getBoundingClientRect()
  return { word, node: caret.node, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } }
}
