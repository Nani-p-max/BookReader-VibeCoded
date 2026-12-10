// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { extractTextFromHtml, wrapTextLines } from './first-page-cover'

describe('extractTextFromHtml', () => {
  it('extracts and normalizes text from chapter HTML', () => {
    const text = extractTextFromHtml('<h1>Chapter One</h1><p>Hello <b>brave</b>   new\nworld.</p>')
    expect(text).toBe('Chapter OneHello brave new world.')
  })

  it('returns empty string for empty markup', () => {
    expect(extractTextFromHtml('<p>  </p>')).toBe('')
  })
})

describe('wrapTextLines', () => {
  it('wraps words greedily within the limit', () => {
    expect(wrapTextLines('the quick brown fox jumps over', 10)).toEqual([
      'the quick',
      'brown fox',
      'jumps over',
    ])
  })

  it('hard-wraps a single very long word', () => {
    const lines = wrapTextLines('abcdefghijklmnopqrst', 8)
    expect(lines.every((l) => l.length <= 8)).toBe(true)
    expect(lines.join('')).toBe('abcdefghijklmnopqrst')
  })

  it('returns no lines for empty text', () => {
    expect(wrapTextLines('', 10)).toEqual([])
  })
})
