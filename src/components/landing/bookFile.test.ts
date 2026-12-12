import { describe, expect, it } from 'vitest'
import { isSupportedBookFile } from './bookFile'

describe('isSupportedBookFile', () => {
  it('accepts pdf, epub and docx by extension or mime', () => {
    expect(isSupportedBookFile('a.PDF', '')).toBe(true)
    expect(isSupportedBookFile('a.epub', '')).toBe(true)
    expect(isSupportedBookFile('a.docx', '')).toBe(true)
    expect(isSupportedBookFile('x', 'application/pdf')).toBe(true)
    expect(isSupportedBookFile('x', 'application/epub+zip')).toBe(true)
  })

  it('rejects other files', () => {
    expect(isSupportedBookFile('a.txt', 'text/plain')).toBe(false)
    expect(isSupportedBookFile('pdf', '')).toBe(false)
  })
})
