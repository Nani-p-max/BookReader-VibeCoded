import type { Book, Highlight, Note } from '../types'

/**
 * IndexedDB storage.
 *
 * Books are split into two stores so that cheap metadata updates (e.g.
 * saving the current page) never rewrite the PDF blob itself:
 *   - `books`      → Book metadata records, keyed by id
 *   - `files`      → { id, blob } records holding the actual PDF files
 * Highlights and notes live in their own stores.
 */

const DB_NAME = 'bookreader'
const DB_VERSION = 1

type StoreName = 'books' | 'files' | 'highlights' | 'notes'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('highlights')) db.createObjectStore('highlights', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', { keyPath: 'id' })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
  return dbPromise
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function getAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDb()
  const tx = db.transaction(store, 'readonly')
  return requestToPromise(tx.objectStore(store).getAll() as IDBRequest<T[]>)
}

async function put(store: StoreName, value: unknown): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  tx.objectStore(store).put(value)
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function remove(store: StoreName, id: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  tx.objectStore(store).delete(id)
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/* ------------------------- Persistence & quota ------------------------- */

/** Ask the browser to keep our IndexedDB from being evicted under storage pressure. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist()
  } catch {
    // Best-effort only.
  }
  return false
}

export interface StorageInfo {
  usageBytes: number
  quotaBytes: number
}

export async function getStorageEstimate(): Promise<StorageInfo | null> {
  try {
    const estimate = await navigator.storage?.estimate?.()
    if (!estimate) return null
    return { usageBytes: estimate.usage ?? 0, quotaBytes: estimate.quota ?? 0 }
  } catch {
    return null
  }
}

export function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/* ------------------------------- Books ------------------------------- */

export async function getBooks(): Promise<Book[]> {
  const books = await getAll<Book>('books')
  return books.sort((a, b) => b.addedAt - a.addedAt)
}

export async function saveBookMeta(book: Book): Promise<void> {
  await put('books', book)
}

export async function saveBookFile(bookId: string, blob: Blob): Promise<void> {
  await put('files', { id: bookId, blob })
}

export async function getBookFile(bookId: string): Promise<Blob | null> {
  const db = await openDb()
  const tx = db.transaction('files', 'readonly')
  const record = await requestToPromise(
    tx.objectStore('files').get(bookId) as IDBRequest<{ id: string; blob: Blob } | undefined>,
  )
  return record?.blob ?? null
}

export async function deleteBook(bookId: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(['books', 'files', 'highlights', 'notes'], 'readwrite')
  tx.objectStore('books').delete(bookId)
  tx.objectStore('files').delete(bookId)

  // Chain the cascading deletes inside the request callbacks so everything
  // is queued on the same transaction before it can auto-commit.
  const highlightsRequest = tx.objectStore('highlights').getAll() as IDBRequest<Highlight[]>
  highlightsRequest.onsuccess = () => {
    for (const h of highlightsRequest.result) {
      if (h.bookId === bookId) tx.objectStore('highlights').delete(h.id)
    }
    const notesRequest = tx.objectStore('notes').getAll() as IDBRequest<Note[]>
    notesRequest.onerror = () => {
      // Transaction error handler below surfaces failures.
    }
    notesRequest.onsuccess = () => {
      for (const n of notesRequest.result) {
        if (n.bookId === bookId) tx.objectStore('notes').delete(n.id)
      }
    }
  }

  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Delete transaction aborted'))
  })
}

/* ----------------------------- Highlights ----------------------------- */

export async function getHighlights(bookId?: string): Promise<Highlight[]> {
  const highlights = await getAll<Highlight>('highlights')
  return bookId ? highlights.filter((h) => h.bookId === bookId) : highlights
}

export async function saveHighlight(highlight: Highlight): Promise<void> {
  await put('highlights', highlight)
}

export async function deleteHighlight(highlightId: string): Promise<void> {
  await remove('highlights', highlightId)
}

/* -------------------------------- Notes -------------------------------- */

export async function getNotes(bookId?: string): Promise<Note[]> {
  const notes = await getAll<Note>('notes')
  return bookId ? notes.filter((n) => n.bookId === bookId) : notes
}

export async function saveNote(note: Note): Promise<void> {
  await put('notes', note)
}

export async function deleteNote(noteId: string): Promise<void> {
  await remove('notes', noteId)
}
