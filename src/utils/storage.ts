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
const DB_VERSION = 2

type StoreName = 'books' | 'files' | 'highlights' | 'notes'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        const tx = request.transaction
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' })

        const highlightsStore = db.objectStoreNames.contains('highlights')
          ? tx?.objectStore('highlights')
          : db.createObjectStore('highlights', { keyPath: 'id' })
        if (highlightsStore && !highlightsStore.indexNames.contains('by_bookId')) {
          highlightsStore.createIndex('by_bookId', 'bookId', { unique: false })
        }

        const notesStore = db.objectStoreNames.contains('notes')
          ? tx?.objectStore('notes')
          : db.createObjectStore('notes', { keyPath: 'id' })
        if (notesStore && !notesStore.indexNames.contains('by_bookId')) {
          notesStore.createIndex('by_bookId', 'bookId', { unique: false })
        }
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }
        resolve(db)
      }
      request.onerror = () => {
        dbPromise = null
        reject(request.error)
      }
      request.onblocked = () => {
        dbPromise = null
        reject(new Error('IndexedDB open was blocked'))
      }
    })
  }
  return dbPromise
}

function requestWithTx<T>(tx: IDBTransaction, request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let result: T
    let hasResult = false
    request.onsuccess = () => {
      result = request.result
      hasResult = true
    }
    request.onerror = () => reject(request.error)
    tx.oncomplete = () => resolve(hasResult ? result : request.result)
    tx.onerror = () => reject(tx.error ?? request.error)
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

async function getAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDb()
  const tx = db.transaction(store, 'readonly')
  return requestWithTx(tx, tx.objectStore(store).getAll() as IDBRequest<T[]>)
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
  const record = await requestWithTx(
    tx,
    tx.objectStore('files').get(bookId) as IDBRequest<{ id: string; blob: Blob } | undefined>,
  )
  return record?.blob ?? null
}

function deleteByBookIdIndex(store: IDBObjectStore, bookId: string) {
  if (store.indexNames.contains('by_bookId')) {
    const keysReq = store.index('by_bookId').getAllKeys(IDBKeyRange.only(bookId))
    keysReq.onsuccess = () => {
      for (const key of keysReq.result) store.delete(key)
    }
    return
  }
  const allReq = store.getAllKeys()
  allReq.onsuccess = () => {
    const cursorReq = store.openCursor()
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result
      if (!cursor) return
      if ((cursor.value as { bookId?: string }).bookId === bookId) cursor.delete()
      cursor.continue()
    }
  }
}

export async function deleteBook(bookId: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(['books', 'files', 'highlights', 'notes'], 'readwrite')
  tx.objectStore('books').delete(bookId)
  tx.objectStore('files').delete(bookId)
  deleteByBookIdIndex(tx.objectStore('highlights'), bookId)
  deleteByBookIdIndex(tx.objectStore('notes'), bookId)

  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Delete transaction aborted'))
  })
}

/* ----------------------------- Highlights ----------------------------- */

export async function getHighlights(bookId?: string): Promise<Highlight[]> {
  if (!bookId) return getAll<Highlight>('highlights')
  const db = await openDb()
  const tx = db.transaction('highlights', 'readonly')
  const store = tx.objectStore('highlights')
  if (store.indexNames.contains('by_bookId')) {
    return requestWithTx(
      tx,
      store.index('by_bookId').getAll(IDBKeyRange.only(bookId)) as IDBRequest<Highlight[]>,
    )
  }
  const all = await requestWithTx(tx, store.getAll() as IDBRequest<Highlight[]>)
  return all.filter((h) => h.bookId === bookId)
}

export async function saveHighlight(highlight: Highlight): Promise<void> {
  await put('highlights', highlight)
}

export async function deleteHighlight(highlightId: string): Promise<void> {
  await remove('highlights', highlightId)
}

/* -------------------------------- Notes -------------------------------- */

export async function getNotes(bookId?: string): Promise<Note[]> {
  if (!bookId) return getAll<Note>('notes')
  const db = await openDb()
  const tx = db.transaction('notes', 'readonly')
  const store = tx.objectStore('notes')
  if (store.indexNames.contains('by_bookId')) {
    return requestWithTx(
      tx,
      store.index('by_bookId').getAll(IDBKeyRange.only(bookId)) as IDBRequest<Note[]>,
    )
  }
  const all = await requestWithTx(tx, store.getAll() as IDBRequest<Note[]>)
  return all.filter((n) => n.bookId === bookId)
}

export async function saveNote(note: Note): Promise<void> {
  await put('notes', note)
}

export async function deleteNote(noteId: string): Promise<void> {
  await remove('notes', noteId)
}
