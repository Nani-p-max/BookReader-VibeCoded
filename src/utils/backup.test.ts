import { describe, expect, it } from 'vitest'
import { createLibraryBackupZip, parseLibraryBackupZip } from './backup'
import type { Book, Highlight, Note } from '../types'

const book: Book = {
  id: 'book-1',
  format: 'epub',
  status: 'reading',
  name: 'sample',
  title: 'Sample Book',
  author: 'A. Writer',
  pageCount: 12,
  lastPage: 3,
  addedAt: 1700000000000,
}
const highlight: Highlight = {
  id: 'h1',
  bookId: 'book-1',
  page: 3,
  text: 'a highlighted passage',
  color: 'yellow',
  rects: [],
  createdAt: 1700000001000,
}
const note: Note = {
  id: 'n1',
  bookId: 'book-1',
  page: 3,
  content: 'my note',
  createdAt: 1700000002000,
  updatedAt: 1700000003000,
}

describe('library backup round-trip', () => {
  it('exports and re-imports books, files, highlights, and notes', async () => {
    const files = new Map([['book-1', new Blob(['fake-epub-bytes'], { type: 'application/epub+zip' })]])
    const zip = await createLibraryBackupZip([book], files, [highlight], [note])
    const parsed = await parseLibraryBackupZip(zip)

    expect(parsed.data.version).toBe(1)
    expect(parsed.data.books).toHaveLength(1)
    expect(parsed.data.books[0]?.title).toBe('Sample Book')
    expect(parsed.data.highlights[0]?.text).toBe('a highlighted passage')
    expect(parsed.data.notes[0]?.content).toBe('my note')
    const restored = parsed.files.get('book-1')
    expect(restored).toBeTruthy()
    expect(await restored?.text()).toBe('fake-epub-bytes')
  })

  it('rejects non-zip input', async () => {
    await expect(parseLibraryBackupZip(new Blob(['not a zip']))).rejects.toThrow()
  })
})
