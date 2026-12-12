import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  displayAuthor,
  fetchDiscoverCatalog,
  POPULAR_SEARCHES,
  type CatalogSource,
  type DiscoverBook,
} from '../utils/discover-catalog'
import { downloadBookFile } from '../utils/download-book'

interface DiscoverPageProps {
  onImportBook: (file: File, opts?: { openAfterImport?: boolean }) => Promise<boolean>
  onBackToShelf: () => void
  onNotify: (message: string, kind?: 'error' | 'success') => void
}

function DiscoverCover({ book, priority }: { book: DiscoverBook; priority?: boolean }) {
  const [failed, setFailed] = useState(false)

  if (book.cover && !failed) {
    return (
      <img
        src={book.cover}
        alt=""
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : undefined}
        onError={() => setFailed(true)}
      />
    )
  }

  return (
    <div className="discover-cover-generated">
      <span className="discover-cover-title">{book.title}</span>
      <span className="discover-cover-author">
        {book.authors[0] ? displayAuthor(book.authors[0]) : ''}
      </span>
    </div>
  )
}

export function DiscoverPage({ onImportBook, onBackToShelf, onNotify }: DiscoverPageProps) {
  const [query, setQuery] = useState('')
  const [activeQuery, setActiveQuery] = useState('')
  const [results, setResults] = useState<DiscoverBook[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [source, setSource] = useState<CatalogSource>('openlibrary')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)

  const requestIdRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  const loadCatalog = useCallback(
    async (
      term: string,
      opts?: {
        page?: number
        append?: boolean
        preferredSource?: Exclude<CatalogSource, 'curated'>
      },
    ) => {
      const requestId = ++requestIdRef.current
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      const append = opts?.append ?? false
      const targetPage = opts?.page ?? 1

      if (append) {
        setLoadingMore(true)
      } else {
        setLoading(true)
        setActiveQuery(term)
      }

      try {
        const data = await fetchDiscoverCatalog(term, {
          page: targetPage,
          preferredSource: opts?.preferredSource,
          signal: controller.signal,
        })
        if (controller.signal.aborted || requestId !== requestIdRef.current) return

        setResults((prev) => {
          if (!append) return data.books
          const seen = new Set(prev.map((b) => b.id))
          return [...prev, ...data.books.filter((b) => !seen.has(b.id))]
        })
        setPage(data.page)
        setHasMore(data.hasMore)
        setSource(data.source)
        setNotice(data.notice ?? null)
      } catch {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return
        setNotice('Could not load more books. Please try again.')
      } finally {
        if (requestId === requestIdRef.current && mountedRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [],
  )

  useEffect(() => {
    mountedRef.current = true
    const frame = requestAnimationFrame(() => {
      void loadCatalog('')
    })
    return () => {
      mountedRef.current = false
      cancelAnimationFrame(frame)
      abortRef.current?.abort()
    }
  }, [loadCatalog])

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault()
    void loadCatalog(query)
  }

  async function handleDownload(book: DiscoverBook, ext: 'epub' | 'pdf') {
    const key = `${book.id}-${ext}`
    setDownloadingId(key)
    try {
      const file = await downloadBookFile(book, ext)
      await onImportBook(file, { openAfterImport: false })
    } catch {
      if (mountedRef.current) {
        onNotify(`Download failed for "${book.title}". Try the other format or another edition.`)
      }
    } finally {
      if (mountedRef.current) setDownloadingId(null)
    }
  }

  return (
    <div className="discover-page">
      <div className="discover-inner">
        <div className="discover-head">
          <button type="button" className="lh-text-link discover-back-btn" onClick={onBackToShelf}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
              <path d="M19 12H5" />
              <path d="m12 19-7-7 7-7" />
            </svg>
            <span>My Shelf</span>
          </button>
          <h1>Discover books</h1>
          <p className="discover-sub">
            Free public-domain classics from Open Library, Internet Archive, and Standard Ebooks:
            download one and it lands straight on your shelf, cover and all.
          </p>
        </div>

        <form className="discover-search" onSubmit={handleSearchSubmit} role="search">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by title or author…"
            aria-label="Search books"
          />
          <button type="submit" className="lh-btn-ink" disabled={loading}>
            {loading ? 'Searching…' : 'Search'}
          </button>
        </form>

        <div className="discover-chips" aria-label="Popular searches">
          {POPULAR_SEARCHES.map((term) => (
            <button
              key={term}
              type="button"
              className="discover-chip"
              onClick={() => {
                setQuery(term)
                void loadCatalog(term)
              }}
            >
              {term}
            </button>
          ))}
        </div>

        {notice && (
          <div className="discover-error" role="alert">
            <span>{notice}</span>
            <button
              type="button"
              className="lh-btn-ghost"
              onClick={() => void loadCatalog(activeQuery)}
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="discover-grid" aria-busy="true" aria-label="Loading books">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="discover-card discover-skeleton">
                <div className="discover-skeleton-cover" />
                <div className="discover-skeleton-line" />
                <div className="discover-skeleton-line short" />
              </div>
            ))}
          </div>
        ) : results.length === 0 ? (
          <p className="discover-empty">No books matched your search. Try another title or author.</p>
        ) : (
          <>
            <div className="discover-grid">
              {results.map((book, idx) => {
                const busyEpub = downloadingId === `${book.id}-epub`
                const busyPdf = downloadingId === `${book.id}-pdf`
                const busy = busyEpub || busyPdf
                return (
                  <article key={book.id} className="discover-card">
                    <div className="discover-book-stage">
                      <span className="discover-book-spine" aria-hidden="true" />
                      <div className="discover-cover">
                        <DiscoverCover key={book.cover ?? book.id} book={book} priority={idx < 2} />
                      </div>
                    </div>
                    <div className="discover-card-body">
                      <h3 title={book.title}>{book.title}</h3>
                      <p className="discover-author">
                        {book.authors.map(displayAuthor).join(', ') || 'Unknown author'}
                      </p>
                      {book.subjects.length > 0 && (
                        <p className="discover-subjects">
                          {book.subjects.slice(0, 3).map((s) => (
                            <span key={s}>{s}</span>
                          ))}
                        </p>
                      )}
                      {typeof book.editions === 'number' && book.editions > 0 ? (
                        <p className="discover-downloads">
                          {book.editions.toLocaleString()} editions
                        </p>
                      ) : typeof book.downloads === 'number' && book.downloads > 0 ? (
                        <p className="discover-downloads">
                          {book.downloads.toLocaleString()} downloads
                        </p>
                      ) : null}
                      <div className="discover-actions">
                        <button
                          type="button"
                          className="lh-btn-ink discover-download-btn"
                          disabled={busy}
                          onClick={() => void handleDownload(book, 'epub')}
                        >
                          {busyEpub ? 'Downloading…' : 'EPUB'}
                        </button>
                        <button
                          type="button"
                          className="lh-btn-ghost discover-download-btn"
                          disabled={busy}
                          onClick={() => void handleDownload(book, 'pdf')}
                        >
                          {busyPdf ? 'Downloading…' : 'PDF'}
                        </button>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>

            {hasMore && (
              <div className="discover-more-row">
                <button
                  type="button"
                  className="lh-btn-ghost"
                  disabled={loadingMore}
                  onClick={() =>
                    void loadCatalog(activeQuery, {
                      page: page + 1,
                      append: true,
                      preferredSource: source === 'curated' ? undefined : source,
                    })
                  }
                >
                  {loadingMore ? 'Loading…' : 'Load more'}
                </button>
              </div>
            )}
          </>
        )}

        <p className="discover-foot">
          Books are free, public-domain editions from{' '}
          <a href="https://openlibrary.org" target="_blank" rel="noreferrer">Open Library</a>,{' '}
          <a href="https://archive.org" target="_blank" rel="noreferrer">Internet Archive</a>, and{' '}
          <a href="https://standardebooks.org" target="_blank" rel="noreferrer">Standard Ebooks</a>.
          Downloads go straight into your local library: no account, and nothing leaves this device
          afterwards.
        </p>
      </div>
    </div>
  )
}
