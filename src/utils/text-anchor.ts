import type { TextAnchor } from '../types'

/**
 * Text anchoring for reflowable formats (EPUB/DOCX).
 *
 * A chapter's visible text is reduced to a whitespace-normalized string in
 * which every character maps back to a (text node, offset) pair in the DOM.
 * Highlight offsets are stored against that normalized string, so they
 * survive reflow, zoom/font changes, and re-renders. If offsets drift (the
 * underlying HTML changed), the stored quote plus its surrounding context
 * is used to relocate the range.
 */

export interface NormalizedTextIndex {
  text: string
  /** positions[i] is the DOM location of normalized character i */
  positions: { node: Text; offset: number }[]
  nodes: Text[]
}

const CONTEXT_LENGTH = 80

export function buildNormalizedTextIndex(root: Element): NormalizedTextIndex {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const parent = (node as Text).parentElement
      if (parent?.closest('script, style')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })

  const nodes: Text[] = []
  let current: Node | null = walker.nextNode()
  while (current) {
    nodes.push(current as Text)
    current = walker.nextNode()
  }

  const chars: string[] = []
  const positions: NormalizedTextIndex['positions'] = []
  let lastWasSpace = true // also trims leading whitespace

  const pushChar = (ch: string, node: Text, offset: number) => {
    chars.push(ch)
    positions.push({ node, offset })
  }

  for (const node of nodes) {
    const value = node.nodeValue ?? ''
    if (value.length === 0) continue
    // Block/inline boundaries read as a single space.
    if (chars.length > 0 && chars[chars.length - 1] !== ' ') {
      pushChar(' ', node, 0)
      lastWasSpace = true
    }
    for (let i = 0; i < value.length; i++) {
      const ch = value[i] as string
      if (/\s/.test(ch)) {
        if (!lastWasSpace) pushChar(' ', node, i)
        lastWasSpace = true
      } else {
        pushChar(ch, node, i)
        lastWasSpace = false
      }
    }
  }

  while (chars.length > 0 && chars[chars.length - 1] === ' ') {
    chars.pop()
    positions.pop()
  }

  return { text: chars.join(''), positions, nodes }
}

function resolveTextPosition(
  container: Node,
  offset: number,
): { node: Text; offset: number } | null {
  let node: Node = container
  let off = offset
  while (node.nodeType !== Node.TEXT_NODE) {
    const children = node.childNodes
    if (children.length === 0) return null
    let child: Node
    if (off < children.length) {
      child = children[off] as Node
      off = 0
    } else {
      child = children[children.length - 1] as Node
      off = child.nodeType === Node.TEXT_NODE ? (child.nodeValue?.length ?? 0) : child.childNodes.length
    }
    node = child
  }
  return { node: node as Text, offset: off }
}

/** Maps a DOM boundary to a normalized-text offset (end is exclusive). */
export function normalizedOffsetFor(
  index: NormalizedTextIndex,
  container: Node,
  offset: number,
  side: 'start' | 'end',
): number {
  const resolved = resolveTextPosition(container, offset)
  if (!resolved) return side === 'start' ? 0 : index.text.length
  const { node, offset: nodeOffset } = resolved

  for (let i = 0; i < index.positions.length; i++) {
    const pos = index.positions[i] as { node: Text; offset: number }
    if (pos.node === node && pos.offset === nodeOffset) return i
  }

  if (side === 'start') {
    for (let i = 0; i < index.positions.length; i++) {
      const pos = index.positions[i] as { node: Text; offset: number }
      if (pos.node === node && pos.offset > nodeOffset) return i
    }
  } else {
    for (let i = 0; i < index.positions.length; i++) {
      const pos = index.positions[i] as { node: Text; offset: number }
      if (pos.node === node && pos.offset >= nodeOffset) return i
    }
  }

  // Boundary lies in a text node that contributed no characters (e.g. empty
  // nodes) or past the node's last mapped character: fall back to document
  // order relative to the mapped nodes.
  let lastOwnIndex = -1
  for (let i = 0; i < index.positions.length; i++) {
    const pos = index.positions[i] as { node: Text; offset: number }
    if (pos.node === node) lastOwnIndex = i
  }
  if (lastOwnIndex >= 0) return lastOwnIndex + 1

  for (let i = 0; i < index.positions.length; i++) {
    const pos = index.positions[i] as { node: Text; offset: number }
    const relation = pos.node.compareDocumentPosition(node)
    if (relation & Node.DOCUMENT_POSITION_FOLLOWING) return i
  }
  return index.text.length
}

export function rangeFromNormalizedOffsets(
  index: NormalizedTextIndex,
  start: number,
  end: number,
): Range | null {
  const clampedStart = Math.max(0, start)
  const clampedEnd = Math.min(index.text.length, end)
  if (clampedStart >= clampedEnd || index.positions.length === 0) return null

  const startPos = index.positions[clampedStart]
  if (!startPos) return null
  let endNode: Text
  let endOffset: number
  if (clampedEnd < index.positions.length) {
    const endPos = index.positions[clampedEnd] as { node: Text; offset: number }
    endNode = endPos.node
    endOffset = endPos.offset
  } else {
    const lastPos = index.positions[index.positions.length - 1] as { node: Text; offset: number }
    endNode = lastPos.node
    endOffset = lastPos.offset + 1
  }

  try {
    const range = document.createRange()
    range.setStart(startPos.node, startPos.offset)
    range.setEnd(endNode, endOffset)
    return range
  } catch {
    return null
  }
}

export function createAnchorFromRange(
  index: NormalizedTextIndex,
  range: Range,
  chapterIndex: number,
): TextAnchor {
  const start = normalizedOffsetFor(index, range.startContainer, range.startOffset, 'start')
  const end = normalizedOffsetFor(index, range.endContainer, range.endOffset, 'end')
  const safeStart = Math.max(0, Math.min(start, index.text.length))
  const safeEnd = Math.max(safeStart, Math.min(end, index.text.length))
  return {
    chapterIndex,
    start: safeStart,
    end: safeEnd,
    quote: index.text.slice(safeStart, safeEnd),
    prefix: index.text.slice(Math.max(0, safeStart - CONTEXT_LENGTH), safeStart),
    suffix: index.text.slice(safeEnd, safeEnd + CONTEXT_LENGTH),
  }
}

/** Expands [start, end) outward to sentence boundaries in normalized text. */
export function sentenceBounds(
  text: string,
  start: number,
  end: number,
): { start: number; end: number } {
  let s = Math.max(0, start)
  while (s > 0) {
    const i = s - 1
    const ch = text[i] ?? ''
    if (ch === '.' || ch === '!' || ch === '?') {
      const next = text[i + 1] ?? ''
      if (next === '' || /\s/.test(next)) break
    }
    if (ch === '\n') break
    s--
  }
  while (s < text.length && text[s] === ' ') s++

  const findSentenceEnd = (from: number): number => {
    let i = Math.max(0, from)
    while (i < text.length) {
      const ch = text[i] ?? ''
      if (ch === '.' || ch === '!' || ch === '?') {
        let j = i + 1
        while (j < text.length && /["”')\]]/.test(text[j] ?? '')) j++
        const next = text[j] ?? ''
        if (next === '' || /\s/.test(next)) return j
      }
      i++
    }
    return text.length
  }
  const firstEnd = findSentenceEnd(s)
  let e = firstEnd >= end ? firstEnd : findSentenceEnd(Math.max(s, end - 1))
  while (e > s && text[e - 1] === ' ') e--
  return { start: s, end: Math.max(s, e) }
}

function contextScore(index: NormalizedTextIndex, anchor: TextAnchor, at: number): number {
  let score = 0
  const prefixLen = Math.min(anchor.prefix.length, CONTEXT_LENGTH)
  const textPrefix = index.text.slice(Math.max(0, at - prefixLen), at)
  const wantedPrefix = anchor.prefix.slice(-prefixLen)
  const minPrefix = Math.min(textPrefix.length, wantedPrefix.length)
  for (let i = 1; i <= minPrefix; i++) {
    if (textPrefix[textPrefix.length - i] !== wantedPrefix[wantedPrefix.length - i]) break
    score++
  }
  const suffixLen = Math.min(anchor.suffix.length, CONTEXT_LENGTH)
  const textSuffix = index.text.slice(at + anchor.quote.length, at + anchor.quote.length + suffixLen)
  const wantedSuffix = anchor.suffix.slice(0, suffixLen)
  const minSuffix = Math.min(textSuffix.length, wantedSuffix.length)
  for (let i = 0; i < minSuffix; i++) {
    if (textSuffix[i] !== wantedSuffix[i]) break
    score++
  }
  return score
}

/** Locates the DOM range for a stored anchor, relocating by quote+context if offsets moved. */
export function findRangeForAnchor(index: NormalizedTextIndex, anchor: TextAnchor): Range | null {
  if (index.text.slice(anchor.start, anchor.end) === anchor.quote) {
    const range = rangeFromNormalizedOffsets(index, anchor.start, anchor.end)
    if (range) return range
  }

  let bestIndex = -1
  let bestScore = -1
  let from = 0
  for (;;) {
    const at = index.text.indexOf(anchor.quote, from)
    if (at === -1) break
    const score = contextScore(index, anchor, at)
    if (score > bestScore) {
      bestScore = score
      bestIndex = at
    }
    from = at + Math.max(1, anchor.quote.length)
  }
  if (bestIndex === -1) return null
  return rangeFromNormalizedOffsets(index, bestIndex, bestIndex + anchor.quote.length)
}
