import { describe, expect, it } from 'vitest'
import { extractSentenceContext, firstWordOf } from './text'

describe('extractSentenceContext', () => {
  const pageText =
    'The morning was quiet. She picked up the ancient tome and opened it slowly. Dust rose into the light.'

  it('returns the sentence containing the selection', () => {
    expect(extractSentenceContext(pageText, 'ancient tome')).toBe(
      'She picked up the ancient tome and opened it slowly.',
    )
  })

  it('falls back to the selection when it is not found in the page text', () => {
    expect(extractSentenceContext(pageText, 'something else entirely')).toBe('something else entirely')
  })

  it('handles a selection at the start of the text', () => {
    expect(extractSentenceContext(pageText, 'morning')).toBe('The morning was quiet.')
  })

  it('handles a selection at the end of the text', () => {
    expect(extractSentenceContext(pageText, 'Dust rose')).toBe('Dust rose into the light.')
  })

  it('collapses whitespace before searching', () => {
    expect(extractSentenceContext('Line one.\n\n  The   quick brown fox jumps.', 'quick brown')).toBe(
      'The quick brown fox jumps.',
    )
  })
})

describe('firstWordOf', () => {
  it('extracts the first word of a phrase', () => {
    expect(firstWordOf('serendipity, however, is rare')).toBe('serendipity')
  })

  it('strips leading punctuation', () => {
    expect(firstWordOf('"Quoted" word')).toBe('Quoted')
  })

  it('keeps internal apostrophes and hyphens', () => {
    expect(firstWordOf("don't-stop believing")).toBe("don't-stop")
  })
})
