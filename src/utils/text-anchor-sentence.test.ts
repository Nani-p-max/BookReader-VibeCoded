import { describe, expect, it } from 'vitest'
import { sentenceBounds } from './text-anchor'

const TEXT = 'First sentence here. The quick brown fox jumps over. Last one!'

describe('sentenceBounds', () => {
  it('expands a mid-sentence range to the whole sentence', () => {
    const start = TEXT.indexOf('quick')
    const bounds = sentenceBounds(TEXT, start, start + 5)
    expect(TEXT.slice(bounds.start, bounds.end)).toBe('The quick brown fox jumps over.')
  })

  it('keeps a range that already covers the sentence', () => {
    const bounds = sentenceBounds(TEXT, 0, 20)
    expect(bounds.start).toBe(0)
    expect(TEXT.slice(bounds.start, bounds.end)).toBe('First sentence here.')
  })

  it('expands to the last sentence', () => {
    const start = TEXT.indexOf('Last')
    const bounds = sentenceBounds(TEXT, start, start + 4)
    expect(TEXT.slice(bounds.start, bounds.end)).toBe('Last one!')
  })
})
