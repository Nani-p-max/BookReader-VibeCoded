import { describe, expect, it } from 'vitest'
import { paginateChapterHtml, splitIntoSentences } from './book-paginate'

describe('splitIntoSentences', () => {
  it('splits prose at sentence boundaries while keeping punctuation', () => {
    const sentences = splitIntoSentences(
      'First sentence here. "Second sentence?" asked Alice! Third one.',
    )
    expect(sentences).toEqual([
      'First sentence here.',
      '"Second sentence?"',
      'asked Alice!',
      'Third one.',
    ])
  })

  it('returns empty array for whitespace-only input', () => {
    expect(splitIntoSentences('   \n\t  ')).toEqual([])
  })
})

describe('paginateChapterHtml', () => {
  it('returns at least one page and preserves title when viewport is zero', () => {
    const pages = paginateChapterHtml('<p>Hello world.</p>', 'Chapter 1', {
      width: 0,
      height: 0,
      fontSize: 18,
    })
    expect(pages).toEqual(['<h2>Chapter 1</h2><p>Hello world.</p>'])
  })
})
