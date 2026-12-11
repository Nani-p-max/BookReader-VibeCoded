import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DictionaryPopup } from './components/DictionaryPopup'
import { SettingsPanel } from './components/SettingsPanel'
import { NotesPanel } from './components/NotesPanel'
import { HighlightsPanel } from './components/HighlightsPanel'
// pdf.js is heavy; load the PDF reader on demand (initial page stays light).
const PdfViewer = lazy(() => import('./components/PdfViewer'))
import { LandingPage } from './components/LandingPage'
import { ShelfPage } from './components/ShelfPage'
import { DiscoverPage } from './components/DiscoverPage'
import { BookOpenIcon, CloseIcon } from './components/icons'

// EPUB/DOCX support (parsers + reader) loads on demand so PDF readers
// don't pay for mammoth/fflate in the initial bundle.
const TextBookViewer = lazy(() => import('./components/TextBookViewer'))
import type { AiDefinition, AnchorRect, Book, BookFormat, BookStatus, Highlight, HighlightColor, Note } from './types'
import { lookupWordWithAi } from './utils/dictionary'
import { fetchOnlineCover } from './utils/cover-fetch'
import { requestPersistentStorage } from './utils/storage'
import { generateFirstPageCover } from './utils/first-page-cover'
import { getSettings, saveSettings, type Settings } from './services/settings'
import {
  deleteBook as deleteBookFromStore,
  deleteHighlight as deleteHighlightFromStore,
  deleteNote as deleteNoteFromStore,
  getBookFile,
  getBooks,
  getHighlights,
  getNotes,
  saveBookFile,
  saveBookMeta,
  saveHighlight as saveHighlightToStore,
  saveNote as saveNoteToStore,
} from './utils/storage'

type SidePanel = 'notes' | 'highlights'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: string }>
}

function generateId(): string {
  return crypto.randomUUID()
}

function imageNaturalWidth(url: string): Promise<number> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img.naturalWidth)
    img.onerror = () => resolve(0)
    img.src = url
  })
}

const ENTERED_KEY = 'bookreader-entered-reader'

function hasEnteredReader(): boolean {
  try {
    // Persisted forever (localStorage): the landing page is skipped after
    // the first visit. The sessionStorage check honors the flag set by
    // earlier versions within the current tab session.
    return (
      window.localStorage.getItem(ENTERED_KEY) === '1' ||
      window.sessionStorage.getItem(ENTERED_KEY) === '1'
    )
  } catch {
    return false
  }
}

function markEnteredReader() {
  try {
    window.localStorage.setItem(ENTERED_KEY, '1')
  } catch {
    // Private mode / blocked storage: landing simply shows again next load.
  }
}

export default function App() {
  const [ready, setReady] = useState(false)
  // Landing page shows only on the very first visit; entering the reader
  // sets a persisted localStorage flag so every later load (including new
  // tabs and PWA relaunches) goes straight to reading. The in-app "About"
  // button returns here anytime.
  const [focusMode, setFocusMode] = useState(false)
  const [view, setView] = useState<'landing' | 'shelf' | 'discover' | 'app'>(() =>
    hasEnteredReader() ? 'app' : 'landing',
  )
  const [mobilePanel, setMobilePanel] = useState<'library' | 'notes' | null>(null)
  const mainRef = useRef<HTMLElement>(null)
  const focusMainOnEnterRef = useRef(false)
  const [books, setBooks] = useState<Book[]>([])
  const [activeBookId, setActiveBookId] = useState<string | null>(null)
  const [activeBlobState, setActiveBlobState] = useState<{ id: string | null; blob: Blob | null }>({
    id: null,
    blob: null,
  })
  const [currentPage, setCurrentPage] = useState(1)
  const [highlights, setHighlights] = useState<Highlight[]>([])
  const [notes, setNotes] = useState<Note[]>([])
  const [sidePanel, setSidePanel] = useState<SidePanel>('notes')
  const [importing, setImporting] = useState(false)
  const [settings, setSettingsState] = useState<Settings>(() => getSettings())
  const [pendingDeleteBook, setPendingDeleteBook] = useState<Book | null>(null)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)

  const [dictWord, setDictWord] = useState('')
  const [dictEntry, setDictEntry] = useState<AiDefinition | null>(null)
  const [dictLoading, setDictLoading] = useState(false)
  const [dictAnchor, setDictAnchor] = useState<AnchorRect>({ left: 8, top: 8, right: 8, bottom: 8 })
  const [dictNonce, setDictNonce] = useState(0)
  const [showDict, setShowDict] = useState(false)

  const [toast, setToast] = useState<{ kind: 'error' | 'success'; message: string } | null>(null)
  const toastTimerRef = useRef<number | undefined>(undefined)
  const dictRequestIdRef = useRef(0)
  const booksRef = useRef(books)
  useEffect(() => {
    booksRef.current = books
  }, [books])

  useEffect(() => {
    return () => window.clearTimeout(toastTimerRef.current)
  }, [])

  const showToast = useCallback((message: string, kind: 'error' | 'success' = 'error') => {
    setToast({ kind, message })
    window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4500)
  }, [])

  /* --------------------------- Initial loading --------------------------- */
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [storedBooks, storedHighlights, storedNotes] = await Promise.all([
          getBooks(),
          getHighlights(),
          getNotes(),
        ])
        if (cancelled) return
        setBooks(storedBooks)
        setHighlights(storedHighlights)
        setNotes(storedNotes)
        const first = storedBooks[0]
        if (first) {
          setActiveBookId(first.id)
          setCurrentPage(first.lastPage)
        }
      } catch (err) {
        console.error('Failed to load library:', err)
        if (!cancelled) showToast('Could not open the local library database in this browser.')
      } finally {
        if (!cancelled) setReady(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [showToast])

  // The blob is only "active" while it belongs to the selected book; deriving
  // this avoids stale files flashing when books are switched or deleted.
  const activeBlob = activeBlobState.id === activeBookId ? activeBlobState.blob : null
  if (activeBookId === null && activeBlobState.id !== null) {
    setActiveBlobState({ id: null, blob: null })
  }

  /* ------------------- Load the active book's PDF blob ------------------- */
  useEffect(() => {
    if (!activeBookId) return
    let cancelled = false
    ;(async () => {
      try {
        const blob = await getBookFile(activeBookId)
        if (!cancelled) setActiveBlobState({ id: activeBookId, blob })
      } catch {
        if (!cancelled) showToast('Failed to load the selected book file.')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeBookId, showToast])

  /* ------------------------------ PWA install ------------------------------ */
  useEffect(() => {
    function onBeforeInstall(e: Event) {
      e.preventDefault()
      setInstallPrompt(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall)
  }, [])

  async function handleInstall() {
    if (!installPrompt) return
    await installPrompt.prompt()
    setInstallPrompt(null)
  }

  /* --------------------------- Landing <-> reader --------------------------- */
  // Landing CTAs land on the bookshelf page; clicking a book there (or a
  // successful import) moves into the reader view.
  const enterReader = useCallback(() => {
    markEnteredReader()
    setView('shelf')
  }, [])

  const goToLanding = useCallback(() => {
    setMobilePanel(null)
    setView('landing')
  }, [])

  // After a deliberate CTA into the reader, move focus to the reader landmark
  // so keyboard/screen-reader users land in context instead of on a dead control.
  useEffect(() => {
    if (view === 'app' && focusMainOnEnterRef.current) {
      focusMainOnEnterRef.current = false
      mainRef.current?.focus({ preventScroll: true })
    }
  }, [view])

  async function handleLandingImport(file: File) {
    markEnteredReader()
    focusMainOnEnterRef.current = true
    await handleImportBook(file)
  }

  function enterFocusMode() {
    setMobilePanel(null)
    setFocusMode(true)
    void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }

  useEffect(() => {
    if (!focusMode) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setFocusMode(false)
    }
    window.addEventListener('keydown', onKey)

    let wakeLock: { release?: () => Promise<void> } | null = null
    let released = false
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> }
    }
    nav.wakeLock
      ?.request('screen')
      .then((sentinel) => {
        if (released) void sentinel.release().catch(() => undefined)
        else wakeLock = sentinel
      })
      .catch(() => undefined)

    return () => {
      released = true
      window.removeEventListener('keydown', onKey)
      void wakeLock?.release?.().catch(() => undefined)
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => undefined)
      }
    }
  }, [focusMode])

  /* ------------------------------ Esc closes dict ------------------------------ */
  useEffect(() => {
    if (!showDict) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setShowDict(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showDict])

  // Starting a new text selection dismisses the definition popup (the
  // define flow itself clears the selection before opening, so this does
  // not fight double-tap/double-click lookups).
  useEffect(() => {
    if (!showDict) return
    function onSelectionChange() {
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed && sel.toString().trim()) setShowDict(false)
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [showDict])

  const activeBook = useMemo(() => books.find((b) => b.id === activeBookId) ?? null, [books, activeBookId])
  const locationLabel = (activeBook?.format ?? 'pdf') === 'pdf' ? 'Page' : 'Chapter'
  const bookHighlights = useMemo(
    () => highlights.filter((h) => h.bookId === activeBookId),
    [highlights, activeBookId],
  )
  const bookNotes = useMemo(
    () => notes.filter((n) => n.bookId === activeBookId),
    [notes, activeBookId],
  )
  const highlightCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const h of highlights) counts[h.bookId] = (counts[h.bookId] ?? 0) + 1
    return counts
  }, [highlights])
  const noteCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const n of notes) counts[n.bookId] = (counts[n.bookId] ?? 0) + 1
    return counts
  }, [notes])

  const settingsPanel = (
    <SettingsPanel
      settings={settings}
      onSave={(newSettings) => {
        setSettingsState(newSettings)
        saveSettings(newSettings)
        showToast('Settings saved', 'success')
      }}
    />
  )

  /* --------------------------------- Books --------------------------------- */
  function handleSelectBook(bookId: string) {
    setActiveBookId(bookId)
    const book = books.find((b) => b.id === bookId)
    if (book) {
      setCurrentPage(book.lastPage)
      // Opening a book puts it on the "Currently Reading" shelf.
      if (book.status !== 'reading') {
        const updated = { ...book, status: 'reading' as BookStatus }
        setBooks((prev) => prev.map((b) => (b.id === bookId ? updated : b)))
        void saveBookMeta(updated).catch(() => undefined)
      }
    }
  }

  function handleOpenBookFromShelf(bookId: string) {
    handleSelectBook(bookId)
    focusMainOnEnterRef.current = true
    setView('app')
  }

  function handleSetBookStatus(bookId: string, status: BookStatus) {
    const book = books.find((b) => b.id === bookId)
    if (!book || book.status === status) return
    const updated = { ...book, status }
    setBooks((prev) => prev.map((b) => (b.id === bookId ? updated : b)))
    void saveBookMeta(updated)
      .then(() => showToast(`Moved to ${status === 'want' ? 'Want to Read' : status === 'finished' ? 'Finished' : 'Currently Reading'}`, 'success'))
      .catch(() => showToast('Failed to move the book.'))
  }

  async function handleFetchCover(book: Book) {
    showToast('Fetching cover from the internet…', 'success')
    let cover = await fetchOnlineCover(book.title ?? book.name, book.author)
    if (!cover) {
      // No cover online — fall back to the book's first page as the cover.
      const blob = await getBookFile(book.id).catch(() => null)
      if (blob) {
        cover = await generateFirstPageCover(blob, book.format ?? 'pdf', book.title ?? book.name)
      }
      if (!cover) {
        showToast('No cover found online, and the first page could not be rendered.')
        return
      }
      showToast('No online cover found — using the first page instead.', 'success')
    }
    const latestBook = booksRef.current.find((b) => b.id === book.id) ?? book
    const updated = { ...latestBook, coverDataUrl: cover }
    try {
      await saveBookMeta(updated)
      setBooks((prev) => prev.map((b) => (b.id === book.id ? { ...b, coverDataUrl: cover } : b)))
      showToast('Cover updated', 'success')
    } catch {
      showToast('Failed to save the cover.')
    }
  }

  /** Re-fetches covers for books whose stored cover is low resolution. */
  async function handleUpgradeCovers() {
    if (books.length === 0) return
    showToast('Upgrading covers to high resolution…', 'success')
    let upgraded = 0
    for (const book of books) {
      const current = book.coverDataUrl
      let needsUpgrade = !current
      if (current) {
        const width = await imageNaturalWidth(current).catch(() => 0)
        needsUpgrade = width > 0 ? width < 700 : true
      }
      if (!needsUpgrade) continue

      let cover = await fetchOnlineCover(book.title ?? book.name, book.author).catch(() => undefined)
      if (!cover) {
        const blob = await getBookFile(book.id).catch(() => null)
        if (blob) {
          cover = await generateFirstPageCover(blob, book.format ?? 'pdf', book.title ?? book.name)
        }
      }
      if (!cover || cover === current) continue
      const latestBook = booksRef.current.find((b) => b.id === book.id) ?? book
      const updated = { ...latestBook, coverDataUrl: cover }
      try {
        await saveBookMeta(updated)
        setBooks((prev) => prev.map((b) => (b.id === book.id ? { ...b, coverDataUrl: cover } : b)))
        upgraded++
      } catch {
        // Keep the existing cover if saving fails.
      }
    }
    showToast(
      upgraded > 0
        ? `Upgraded ${upgraded} cover${upgraded === 1 ? '' : 's'} to high resolution`
        : 'All covers are already high resolution',
      'success',
    )
  }

  async function handleExportLibrary() {
    try {
      const files = new Map<string, Blob>()
      for (const book of books) {
        const blob = await getBookFile(book.id).catch(() => null)
        if (blob) files.set(book.id, blob)
      }
      const { createLibraryBackupZip } = await import('./utils/backup')
      const zip = await createLibraryBackupZip(books, files, highlights, notes)
      const url = URL.createObjectURL(zip)
      const a = document.createElement('a')
      a.href = url
      a.download = `bookwormlens-backup-${new Date().toISOString().slice(0, 10)}.zip`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      showToast('Library backup downloaded', 'success')
    } catch {
      showToast('Failed to create the backup.')
    }
  }

  async function handleImportBackup(file: File) {
    try {
      const { parseLibraryBackupZip } = await import('./utils/backup')
      const { data, files } = await parseLibraryBackupZip(file)
      let restored = 0
      for (const book of data.books) {
        const blob = files.get(book.id)
        if (!blob) continue
        await saveBookFile(book.id, blob)
        await saveBookMeta(book)
        restored++
      }
      for (const highlight of data.highlights) await saveHighlightToStore(highlight)
      for (const note of data.notes) await saveNoteToStore(note)

      const [freshBooks, freshHighlights, freshNotes] = await Promise.all([
        getBooks(),
        getHighlights(),
        getNotes(),
      ])
      setBooks(freshBooks)
      setHighlights(freshHighlights)
      setNotes(freshNotes)
      if (!activeBookId && freshBooks[0]) {
        setActiveBookId(freshBooks[0].id)
        setCurrentPage(freshBooks[0].lastPage)
      }
      showToast(
        `Restored ${restored} book${restored === 1 ? '' : 's'} from backup`,
        'success',
      )
    } catch (err) {
      console.error('Backup import failed:', err)
      showToast('That file is not a valid BookwormLens backup (.zip).')
    }
  }

  const persistPage = useCallback(
    (page: number) => {
      if (!activeBookId) return
      const latestBook = booksRef.current.find((b) => b.id === activeBookId)
      if (!latestBook) return
      const updated = { ...latestBook, lastPage: page }
      setBooks((prev) => prev.map((b) => (b.id === activeBookId ? { ...b, lastPage: page } : b)))
      void saveBookMeta(updated).catch(() => undefined)
    },
    [activeBookId],
  )

  function handlePageChange(page: number) {
    setCurrentPage(page)
    persistPage(page)
  }

  async function handleImportBook(
    file: File,
    opts?: { openAfterImport?: boolean },
  ): Promise<boolean> {
    const format: BookFormat | null =
      file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
        ? 'pdf'
        : file.type === 'application/epub+zip' || /\.epub$/i.test(file.name)
          ? 'epub'
          : file.type ===
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
              /\.docx$/i.test(file.name)
            ? 'docx'
            : null
    if (!format) {
      showToast('Please select a PDF, EPUB, or DOCX file.')
      return false
    }

    setImporting(true)
    // Ask the browser to protect local library data from automatic eviction.
    void requestPersistentStorage()
    try {
      const buffer = await file.arrayBuffer()
      const baseName = file.name.replace(/\.(pdf|epub|docx)$/i, '')
      let pageCount: number
      let title: string | undefined
      let author: string | undefined
      let coverDataUrl: string | undefined

      const mimeType =
        format === 'pdf'
          ? 'application/pdf'
          : format === 'epub'
            ? 'application/epub+zip'
            : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      const fileBlob = new Blob([buffer], { type: mimeType })

      if (format === 'pdf') {
        const { getPdfInfo } = await import('./utils/pdf-info')
        const info = await getPdfInfo(buffer.slice(0))
        pageCount = info.pageCount
        title = info.title
        author = info.author
        coverDataUrl = info.coverDataUrl
      } else if (format === 'epub') {
        const { parseEpub } = await import('./utils/epub')
        const parsed = await parseEpub(fileBlob)
        try {
          pageCount = parsed.chapters.length
          title = parsed.title
          author = parsed.author
          coverDataUrl = parsed.coverDataUrl
        } finally {
          for (const url of parsed.objectUrls) URL.revokeObjectURL(url)
        }
      } else {
        const { parseDocx } = await import('./utils/docx')
        const parsed = await parseDocx(fileBlob, baseName)
        pageCount = parsed.chapters.length
        title = parsed.firstHeading
      }

      // First add: fetch the book's real cover from the internet for the
      // 3D shelf (falls back to the file's own first-page/EPUB cover).
      const onlineCover = await fetchOnlineCover(title ?? baseName, author).catch(() => undefined)
      if (onlineCover) {
        coverDataUrl = onlineCover
      } else if (!coverDataUrl) {
        // Nothing online and no embedded cover: use the first page.
        coverDataUrl = await generateFirstPageCover(
          fileBlob,
          format,
          title ?? baseName,
        )
      }

      const book: Book = {
        id: generateId(),
        format,
        status: 'reading',
        name: baseName,
        title,
        author,
        coverDataUrl,
        pageCount,
        lastPage: 1,
        addedAt: Date.now(),
        fileSize: file.size,
      }
      await saveBookFile(book.id, fileBlob)
      await saveBookMeta(book)
      setBooks((prev) => [book, ...prev])
      setActiveBookId(book.id)
      setActiveBlobState({ id: book.id, blob: fileBlob })
      setCurrentPage(1)
      if (opts?.openAfterImport === false) {
        setView('shelf')
      } else {
        focusMainOnEnterRef.current = true
        setView('app')
      }
      showToast(`Imported "${book.title ?? book.name}"`, 'success')
      return true
    } catch (err) {
      console.error('Import failed:', err)
      const errorName = (err as { name?: string } | null)?.name
      if (errorName === 'QuotaExceededError') {
        showToast('Browser storage is full. Export a backup from My Shelf, then delete some books and try again.')
      } else {
        const detail = err instanceof Error ? err.message.split('\n')[0] : ''
        showToast(
          detail
            ? `Import failed: ${detail.slice(0, 110)}`
            : 'Failed to import this file. It may be corrupted or password-protected.',
        )
      }
      return false
    } finally {
      setImporting(false)
    }
  }

  async function handleDeleteBookConfirmed() {
    const book = pendingDeleteBook
    setPendingDeleteBook(null)
    if (!book) return
    try {
      await deleteBookFromStore(book.id)
    } catch {
      showToast('Failed to remove the book from storage.')
      return
    }
    const remaining = books.filter((b) => b.id !== book.id)
    setBooks(remaining)
    setHighlights((prev) => prev.filter((h) => h.bookId !== book.id))
    setNotes((prev) => prev.filter((n) => n.bookId !== book.id))
    if (activeBookId === book.id) {
      const next = remaining[0] ?? null
      setActiveBookId(next?.id ?? null)
      setCurrentPage(next?.lastPage ?? 1)
    }
  }

  /* ------------------------------ Highlights ------------------------------ */
  async function handleAddHighlight(data: Omit<Highlight, 'id' | 'createdAt'>) {
    const highlight: Highlight = { ...data, id: generateId(), createdAt: Date.now() }
    try {
      await saveHighlightToStore(highlight)
      setHighlights((prev) => [...prev, highlight])
    } catch {
      showToast('Failed to save highlight.')
    }
  }

  async function handleDeleteHighlight(highlightId: string) {
    try {
      await deleteHighlightFromStore(highlightId)
      setHighlights((prev) => prev.filter((h) => h.id !== highlightId))
    } catch {
      showToast('Failed to delete highlight.')
    }
  }

  async function handleRecolorHighlight(highlightId: string, color: HighlightColor) {
    const target = highlights.find((h) => h.id === highlightId)
    if (!target) return
    const updated = { ...target, color }
    try {
      await saveHighlightToStore(updated)
      setHighlights((prev) => prev.map((h) => (h.id === highlightId ? updated : h)))
    } catch {
      showToast('Failed to update highlight colour.')
    }
  }

  /* --------------------------------- Notes --------------------------------- */
  async function handleAddNote(content: string, page: number, highlightId?: string) {
    if (!activeBookId) return
    const now = Date.now()
    const note: Note = {
      id: generateId(),
      bookId: activeBookId,
      page,
      content,
      highlightId,
      createdAt: now,
      updatedAt: now,
    }
    try {
      await saveNoteToStore(note)
      setNotes((prev) => [note, ...prev])
      setSidePanel('notes')
    } catch {
      showToast('Failed to save note.')
    }
  }

  async function handleUpdateNote(note: Note) {
    try {
      await saveNoteToStore(note)
      setNotes((prev) => prev.map((n) => (n.id === note.id ? note : n)))
    } catch {
      showToast('Failed to update note.')
    }
  }

  async function handleDeleteNote(noteId: string) {
    try {
      await deleteNoteFromStore(noteId)
      setNotes((prev) => prev.filter((n) => n.id !== noteId))
    } catch {
      showToast('Failed to delete note.')
    }
  }

  function handleAddNoteFromSelection(text: string, page: number) {
    setSidePanel('notes')
    setMobilePanel('notes')
    void handleAddNote(`"${text}"\n\n`, page)
  }

  function handleAddNoteForHighlight(highlight: Highlight) {
    setSidePanel('notes')
    setMobilePanel('notes')
    void handleAddNote(`"${highlight.text}"\n\n`, highlight.page, highlight.id)
  }

  /* --------------------------------- Define --------------------------------- */
  async function handleDefineWord(
    word: string,
    contextSentence: string,
    anchor: AnchorRect,
  ) {
    const requestId = ++dictRequestIdRef.current
    setDictWord(word)
    setDictAnchor(anchor)
    setDictNonce((n) => n + 1)
    setShowDict(true)
    setDictLoading(true)
    setDictEntry(null)

    const def = await lookupWordWithAi(word, contextSentence, settings.ai)
    if (requestId !== dictRequestIdRef.current) return
    setDictEntry(def)
    setDictLoading(false)
  }

  /* --------------------------------- Export --------------------------------- */
  function handleExportHighlights() {
    if (bookHighlights.length === 0) {
      showToast('No highlights to export for this book.')
      return
    }
    const lines = [...bookHighlights]
      .sort((a, b) => a.page - b.page)
      .map((h) => `## ${locationLabel} ${h.page} — ${h.color}\n\n> ${h.text}\n`)
    const markdown = `# Highlights for "${activeBook?.title ?? activeBook?.name ?? 'Unknown'}"\n\n${lines.join('\n')}`
    const blob = new Blob([markdown], { type: 'text/markdown' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${activeBook?.name || 'highlights'}-highlights.md`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  if (!ready) {
    return (
      <div className="app">
        <div className="reader-placeholder" role="status">
          <div className="loading-spinner" aria-hidden="true" />
          <p>Opening your library…</p>
        </div>
      </div>
    )
  }

  if (view === 'landing') {
    return (
      <LandingPage
        books={books}
        bookCount={books.length}
        hasActiveBook={activeBook !== null}
        onEnterReader={enterReader}
        onImportBook={handleLandingImport}
        installAvailable={installPrompt !== null}
        onInstall={handleInstall}
      />
    )
  }

  return (
    <div className={`app${focusMode ? ' focus-mode' : ''}`}>
      <a className="skip-link" href="#main-content">
        Skip to reader
      </a>
      {focusMode && (
        <button
          type="button"
          className="focus-exit-btn"
          onClick={() => setFocusMode(false)}
          aria-label="Exit focus mode"
          title="Exit focus mode"
        >
          <CloseIcon />
        </button>
      )}
      {view !== 'shelf' && !focusMode && (
      <header className="app-header lh-app-header">
        <div className="lh-header-bar lh-app-bar">
        <button
          type="button"
          className="brand brand-button"
          onClick={goToLanding}
          aria-label="BookwormLens — about page"
          title="About BookwormLens"
        >
          <span className="brand-icon" aria-hidden="true">
            <svg viewBox="0 0 64 64" className="lh-logo">
              <rect width="64" height="64" rx="14" fill="#141414" />
              <g transform="scale(2)">
                <path d="M6 7h5.5A3.5 3.5 0 0 1 15 10.5v13A2.6 2.6 0 0 0 12.6 21H6z" fill="#faf5eb" />
                <path d="M26 7h-5.5A3.5 3.5 0 0 0 17 10.5v13a2.6 2.6 0 0 1 2.4-2.5H26z" fill="#faf5eb" />
                <path d="M9 11h4M9 14.5h4M19 11h4M19 14.5h4" stroke="#141414" strokeWidth="1.6" strokeLinecap="round" />
                <rect x="8.6" y="17" width="6.8" height="2.4" rx="1.2" fill="#ffd83d" />
                <circle cx="21" cy="19" r="6.5" fill="rgba(255,216,61,0.28)" stroke="#f5b83d" strokeWidth="2.2" />
                <path d="M25.5 23.5L29 27" stroke="#f5b83d" strokeWidth="3" strokeLinecap="round" />
              </g>
            </svg>
          </span>
          <span className="brand-text">
            <span className="brand-name">BookwormLens</span>
            <span className="tagline">PDF · EPUB · DOCX — on this device</span>
          </span>
        </button>
        <div className="header-right">
          <button
            type="button"
            className="btn btn-sm header-panel-toggle"
            aria-expanded={mobilePanel === 'notes'}
            aria-controls="notes-sidebar"
            onClick={() => setMobilePanel((p) => (p === 'notes' ? null : 'notes'))}
          >
            Notes
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setView('shelf')}
            aria-pressed={false}
            aria-label="Open my bookshelf"
          >
            My Shelf
          </button>
          <button type="button" className="btn btn-sm lh-hide-sm" onClick={goToLanding} aria-label="Back to the landing page">
            About
          </button>
          {installPrompt && (
            <button type="button" className="btn btn-sm lh-hide-sm" onClick={handleInstall}>
              Install app
            </button>
          )}
          {settingsPanel}
        </div>
        </div>
      </header>
      )}

      {view === 'discover' ? (
        <DiscoverPage
          onImportBook={handleImportBook}
          onBackToShelf={() => setView('shelf')}
          onNotify={showToast}
        />
      ) : view === 'shelf' ? (
        <ShelfPage
          books={books}
          activeBookId={activeBookId}
          highlightCounts={highlightCounts}
          noteCounts={noteCounts}
          onGoLanding={() => setView('landing')}
          headerRight={settingsPanel}
          onOpenBook={handleOpenBookFromShelf}
          onImportBook={handleImportBook}
          onSetStatus={handleSetBookStatus}
          onFetchCover={(book) => void handleFetchCover(book)}
          onUpgradeCovers={() => void handleUpgradeCovers()}
          onExportLibrary={() => void handleExportLibrary()}
          onImportBackup={(file) => void handleImportBackup(file)}
          onOpenDiscover={() => setView('discover')}
          onDeleteBook={(bookId) => {
            const book = books.find((b) => b.id === bookId)
            if (book) setPendingDeleteBook(book)
          }}
          onBackToReader={() => {
            focusMainOnEnterRef.current = true
            setView('app')
          }}
        />
      ) : (
      <div
        className={`app-body${mobilePanel === 'library' ? ' show-library' : ''}${mobilePanel === 'notes' ? ' show-notes' : ''}`}
        onClick={(e) => {
          // Mobile: tapping outside the notes drawer (backdrop / page) closes it.
          if (mobilePanel === 'notes' && !(e.target as HTMLElement).closest('.side-panel')) {
            setMobilePanel(null)
          }
        }}
      >
        <main className="reader-main" id="main-content" tabIndex={-1} ref={mainRef} aria-label="Reader">
          {importing && (
            <div className="reader-placeholder" role="status">
              <div className="loading-spinner" aria-hidden="true" />
              <p>Importing book…</p>
            </div>
          )}

          {!importing && !activeBook && (
            <div className="reader-placeholder">
              <div className="placeholder-icon" aria-hidden="true">
                <BookOpenIcon />
              </div>
              <h2>Welcome to BookwormLens</h2>
              <p>Import a PDF, EPUB, or DOCX from My Shelf to start reading.</p>
              <ul className="feature-list">
                <li>Highlight passages in four colours</li>
                <li>Look up word definitions in context</li>
                <li>Take notes linked to pages and chapters</li>
              </ul>
            </div>
          )}

          {!importing && activeBook && !activeBlob && (
            <div className="reader-placeholder">
              <div className="loading-spinner" />
              <p>Loading book…</p>
            </div>
          )}

          {!importing && activeBook && activeBlob && (activeBook.format ?? 'pdf') === 'pdf' ? (
            <Suspense
              fallback={
                <div className="reader-placeholder" role="status">
                  <div className="loading-spinner" aria-hidden="true" />
                  <p>Loading book…</p>
                </div>
              }
            >
            <PdfViewer
              key={activeBook.id}
              pdfBlob={activeBlob}
              bookId={activeBook.id}
              page={currentPage}
              highlights={bookHighlights}
              onPageChange={handlePageChange}
              onAddHighlight={handleAddHighlight}
              onDefineWord={handleDefineWord}
              onAddNoteFromSelection={handleAddNoteFromSelection}
              onAddNoteForHighlight={handleAddNoteForHighlight}
              onCopied={() => showToast('Copied to clipboard', 'success')}
              focusMode={focusMode}
              onEnterFocusMode={enterFocusMode}
              onDeleteHighlight={handleDeleteHighlight}
              onUpdateHighlightColor={handleRecolorHighlight}
              defaultColor={settings.defaultHighlightColor}
              initialZoom={settings.zoom}
            />
            </Suspense>
          ) : null}

          {!importing && activeBook && activeBlob && (activeBook.format ?? 'pdf') !== 'pdf' && (
            <Suspense
              fallback={
                <div className="reader-placeholder">
                  <div className="loading-spinner" />
                  <p>Loading book…</p>
                </div>
              }
            >
              <TextBookViewer
              key={activeBook.id}
              bookBlob={activeBlob}
              format={activeBook.format === 'epub' ? 'epub' : 'docx'}
              fallbackTitle={activeBook.title ?? activeBook.name}
              bookId={activeBook.id}
              page={currentPage}
              highlights={bookHighlights}
              onLocationChange={handlePageChange}
              onAddHighlight={handleAddHighlight}
              onDefineWord={handleDefineWord}
              onAddNoteFromSelection={handleAddNoteFromSelection}
              onAddNoteForHighlight={handleAddNoteForHighlight}
              onCopied={() => showToast('Copied to clipboard', 'success')}
              focusMode={focusMode}
              onEnterFocusMode={enterFocusMode}
              onDeleteHighlight={handleDeleteHighlight}
              onUpdateHighlightColor={handleRecolorHighlight}
              />
            </Suspense>
          )}
        </main>

        <aside className="side-panel" id="notes-sidebar" aria-label="Notes and highlights">
          <div className="mobile-panel-bar">
            <button
              type="button"
              className="drawer-close"
              onClick={() => setMobilePanel(null)}
              aria-label="Close notes and highlights panel"
            >
              <CloseIcon />
            </button>
          </div>
          <div className="panel-tabs" role="tablist" aria-label="Study panel">
            <button
              type="button"
              role="tab"
              aria-selected={sidePanel === 'notes'}
              className={sidePanel === 'notes' ? 'active' : ''}
              onClick={() => setSidePanel('notes')}
            >
              Notes
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidePanel === 'highlights'}
              className={sidePanel === 'highlights' ? 'active' : ''}
              onClick={() => setSidePanel('highlights')}
            >
              Highlights
            </button>
          </div>

          {sidePanel === 'notes' ? (
            <NotesPanel
              notes={bookNotes}
              highlights={bookHighlights}
              currentPage={currentPage}
              locationLabel={locationLabel}
              onAddNote={handleAddNote}
              onUpdateNote={handleUpdateNote}
              onDeleteNote={handleDeleteNote}
              onGoToPage={handlePageChange}
            />
          ) : (
            <HighlightsPanel
              highlights={bookHighlights}
              locationLabel={locationLabel}
              onGoToPage={handlePageChange}
              onDeleteHighlight={handleDeleteHighlight}
              onExport={handleExportHighlights}
              onRecolorHighlight={handleRecolorHighlight}
            />
          )}
        </aside>
      </div>
      )}

      {pendingDeleteBook && (
        <div className="settings-overlay" onClick={() => setPendingDeleteBook(null)}>
          <div
            className="settings-modal confirm-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-delete-title"
            aria-describedby="confirm-delete-desc"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="settings-header">
              <h3 id="confirm-delete-title">Remove book?</h3>
              <button
                type="button"
                className="settings-close"
                onClick={() => setPendingDeleteBook(null)}
                aria-label="Cancel removal"
              >
                <CloseIcon />
              </button>
            </div>
            <div className="settings-body">
              <p id="confirm-delete-desc">
                Remove "{pendingDeleteBook.title ?? pendingDeleteBook.name}" and all of its
                highlights and notes? This cannot be undone.
              </p>
            </div>
            <div className="settings-footer">
              <button type="button" className="btn" autoFocus onClick={() => setPendingDeleteBook(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={handleDeleteBookConfirmed}>
                Remove book
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status" aria-live="polite">
          <span>{toast.message}</span>
          <button type="button" className="toast-close" onClick={() => setToast(null)} aria-label="Dismiss notification">
            <CloseIcon />
          </button>
        </div>
      )}

      {showDict && (
        <DictionaryPopup
          word={dictWord}
          entry={dictEntry}
          loading={dictLoading}
          anchor={dictAnchor}
          nonce={dictNonce}
          onClose={() => setShowDict(false)}
        />
      )}
    </div>
  )
}
