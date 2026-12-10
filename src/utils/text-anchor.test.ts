// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  buildNormalizedTextIndex,
  createAnchorFromRange,
  findRangeForAnchor,
} from './text-anchor'

function findTextNode(root: Element, needle: string): Text {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node) {
    if ((node as Text).nodeValue?.includes(needle)) return node as Text
    node = walker.nextNode()
  }
  throw new Error(`text node containing "${needle}" not found`)
}

function makeChapter(html: string): HTMLElement {
  const el = document.createElement('div')
  el.innerHTML = html
  document.body.appendChild(el)
  return el
}

describe('buildNormalizedTextIndex', () => {
  it('normalizes whitespace across inline elements and blocks', () => {
    const el = makeChapter('<p>The <em>quick</em>   brown\nfox.</p><p>Second paragraph.</p>')
    const index = buildNormalizedTextIndex(el)
    expect(index.text).toBe('The quick brown fox. Second paragraph.')
  })
})

describe('anchor round-trip', () => {
  it('creates an anchor from a selection spanning inline elements', () => {
    const el = makeChapter('<p>The <em>quick</em> brown fox jumps.</p>')
    const index = buildNormalizedTextIndex(el)

    const startNode = findTextNode(el, 'quick')
    const endNode = findTextNode(el, 'brown')
    const range = document.createRange()
    range.setStart(startNode, 0)
    range.setEnd(endNode, (endNode.nodeValue ?? '').indexOf('brown') + 'brown'.length)

    const anchor = createAnchorFromRange(index, range, 0)
    expect(anchor.quote).toBe('quick brown')
    expect(anchor.prefix.endsWith('The ')).toBe(true)
    expect(anchor.suffix.startsWith(' fox')).toBe(true)

    const located = findRangeForAnchor(index, anchor)
    expect(located?.toString()).toBe('quick brown')
  })

  it('relocates a highlight by quote+context after offsets shift', () => {
    const el = makeChapter('<p>The <em>quick</em> brown fox jumps.</p>')
    const index = buildNormalizedTextIndex(el)
    const range = document.createRange()
    range.setStart(findTextNode(el, 'quick'), 0)
    const endNode = findTextNode(el, 'brown')
    range.setEnd(endNode, (endNode.nodeValue ?? '').indexOf('brown') + 'brown'.length)
    const anchor = createAnchorFromRange(index, range, 0)

    // Simulate an EPUB re-render inserting text before the highlight.
    const p = el.querySelector('p') as HTMLElement
    p.insertBefore(document.createTextNode('Once upon a time, '), p.firstChild)

    const shiftedIndex = buildNormalizedTextIndex(el)
    const located = findRangeForAnchor(shiftedIndex, anchor)
    expect(located?.toString()).toBe('quick brown')
  })

  it('disambiguates repeated quotes using surrounding context', () => {
    const el = makeChapter('<p>The cat sat down. The dog sat down.</p>')
    const index = buildNormalizedTextIndex(el)
    const anchor = {
      chapterIndex: 0,
      start: 0,
      end: 0,
      quote: 'sat',
      prefix: 'The dog ',
      suffix: ' down.',
    }
    const located = findRangeForAnchor(index, anchor)
    expect(located?.toString()).toBe('sat')
    if (located) {
      const firstSat = index.text.indexOf('sat')
      const secondSat = index.text.indexOf('sat', firstSat + 1)
      const normalizedStart = index.positions.findIndex(
        (pos) => pos.node === located.startContainer && pos.offset === located.startOffset,
      )
      expect(normalizedStart).toBe(secondSat)
    }
  })
})
