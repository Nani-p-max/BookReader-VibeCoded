import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { Book, Highlight, Note } from '../types'

/**
 * Whole-library backup as a single .zip:
 *   library.json          – books metadata, highlights, notes (version 1)
 *   files/{bookId}.{ext}  – the book files themselves
 *
 * Exporting before clearing browser data / switching devices is the
 * supported way to keep a local-first library safe.
 */

export interface LibraryBackup {
  version: 1
  exportedAt: number
  books: Book[]
  highlights: Highlight[]
  notes: Note[]
}

export interface ParsedBackup {
  data: LibraryBackup
  files: Map<string, Blob>
}

function extensionFor(book: Book): string {
  return book.format ?? 'pdf'
}

export async function createLibraryBackupZip(
  books: Book[],
  files: Map<string, Blob>,
  highlights: Highlight[],
  notes: Note[],
): Promise<Blob> {
  const data: LibraryBackup = {
    version: 1,
    exportedAt: Date.now(),
    books,
    highlights,
    notes,
  }
  const entries: Record<string, Uint8Array> = {
    'library.json': strToU8(JSON.stringify(data)),
  }
  for (const book of books) {
    const blob = files.get(book.id)
    if (!blob) continue
    entries[`files/${book.id}.${extensionFor(book)}`] = new Uint8Array(await blob.arrayBuffer())
  }
  return new Blob([zipSync(entries) as BlobPart], { type: 'application/zip' })
}

export async function parseLibraryBackupZip(source: Blob): Promise<ParsedBackup> {
  const bytes = new Uint8Array(await source.arrayBuffer())
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(bytes)
  } catch {
    throw new Error('Not a valid backup zip file.')
  }
  const jsonBytes = entries['library.json']
  if (!jsonBytes) throw new Error('Backup is missing library.json.')
  let data: LibraryBackup
  try {
    data = JSON.parse(strFromU8(jsonBytes)) as LibraryBackup
  } catch {
    throw new Error('Backup library.json is corrupted.')
  }
  if (data.version !== 1 || !Array.isArray(data.books) || !Array.isArray(data.highlights) || !Array.isArray(data.notes)) {
    throw new Error('Unsupported backup format.')
  }

  const files = new Map<string, Blob>()
  for (const [path, content] of Object.entries(entries)) {
    if (!path.startsWith('files/')) continue
    const fileName = path.slice('files/'.length)
    const dotIdx = fileName.lastIndexOf('.')
    const id = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName
    if (!id) continue
    files.set(id, new Blob([content as BlobPart], { type: 'application/octet-stream' }))
  }
  return { data, files }
}
