import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { downloadBookFile } from '../utils/download-book'
import {
  buildGutendexSearchUrl,
  displayAuthor,
  fetchCatalogPage,
  type CatalogBook,
} from '../utils/discover-catalog'

interface DiscoverPageProps {
  onImportBook: (file: File, opts?: { openAfterImport?: boolean }) => Promise<boolean>
  onBackToShelf: () => void
  onNotify: (message: string, kind?: 'error' | 'success') => void
}

const POPULAR_SEARCHES = [
  'Jane Austen',
  'Sherlock Holmes',
  'Science fiction',
  'Philosophy',
  'Mark Twain',
  'Poetry',
]

function BookCover({
  cover,
  title,
  author,
}: {
  cover?: string
  title: string
  author?: string
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const showImage = Boolean(cover && failedUrl !== cover)

  return (
    <div className="discover-cover">
      {showImage ? (
        <img
          src={cover}
          alt=""
          loading="lazy"
          onError={() => {
            if (cover) setFailedUrl(cover)
          }}
          onLoad={(e) => {
            // Open Library can serve a 1x1 blank placeholder GIF when a cover is missing.
            if (
              cover &&
              (e.currentTarget.naturalWidth <= 1 || e.currentTarget.naturalHeight <= 1)
            ) {
              setFailedUrl(cover)
            }
          }}
        />
      ) : (
        <div className="discover-cover-generated">
          <span className="discover-cover-title">{title}</span>
          <span className="discover-cover-author">{author ? displayAuthor(author) : ''}</span>
        </div>
      )}
    </div>
  )
}

export function DiscoverPage({ onImportBook, onBackToShelf, onNotify }: DiscoverPageProps) {
  const [query, setQuery] = useState('')
  const [committedQuery, setCommittedQuery] = useState('')
  const [results, setResults] = useState<CatalogBook[]>([])
  const [nextUrl, setNextUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [failedLoadMore, setFailedLoadMore] = useState(false)
  const [downloadingKeys, setDownloadingKeys] = useState<Set<string>>(() => new Set())

  const requestIdRef = useRef(0)
  const catalogAbortRef = useRef<AbortController | null>(null)
  const inFlightDownloadsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      catalogAbortRef.current?.abort()
    }
  }, [])

  const runSearch = useCallback(async (term: string) => {
    const cleanTerm = term.trim()
    catalogAbortRef.current?.abort()
    const controller = new AbortController()
    catalogAbortRef.current = controller
    const requestId = ++requestIdRef.current

    setCommittedQuery(cleanTerm)
    setLoading(true)
    setLoadingMore(false)
    setNextUrl(null)
    setFailedLoadMore(false)
    setError(null)

    try {
      const page = await fetchCatalogPage(buildGutendexSearchUrl(cleanTerm), {
        append: false,
        term: cleanTerm,
        signal: controller.signal,
      })
      if (!mountedRef.current || requestId !== requestIdRef.current) return
      setResults(page.books)
      setNextUrl(page.nextUrl)
      setError(page.warning)
    } catch {
      if (!mountedRef.current || requestId !== requestIdRef.current || controller.signal.aborted) {
        return
      }
      setError('Could not load the book catalog. Please try again.')
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }, [])

  const handleLoadMore = useCallback(async () => {
    if (!nextUrl || loading || loadingMore) return
    const targetUrl = nextUrl

    catalogAbortRef.current?.abort()
    const controller = new AbortController()
    catalogAbortRef.current = controller
    const requestId = ++requestIdRef.current

    setLoadingMore(true)
    setFailedLoadMore(false)

    try {
      const page = await fetchCatalogPage(targetUrl, {
        append: true,
        term: committedQuery,
        signal: controller.signal,
      })
      if (!mountedRef.current || requestId !== requestIdRef.current) return
      setResults((prev) => {
        const seen = new Set(prev.map((b) => b.uid))
        return [...prev, ...page.books.filter((b) => !seen.has(b.uid))]
      })
      setNextUrl(page.nextUrl)
      setError(null)
    } catch {
      if (!mountedRef.current || requestId !== requestIdRef.current || controller.signal.aborted) {
        return
      }
      setFailedLoadMore(true)
      setError('Could not load more books. Please try again.')
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setLoadingMore(false)
      }
    }
  }, [committedQuery, loading, loadingMore, nextUrl])

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      void runSearch('')
    })
    return () => cancelAnimationFrame(frame)
  }, [runSearch])

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault()
    void runSearch(query)
  }

  function handleRetry() {
    if (failedLoadMore && nextUrl) {
      void handleLoadMore()
    } else {
      void runSearch(committedQuery)
    }
  }

  async function handleDownload(book: CatalogBook, ext: 'epub' | 'pdf') {
    const formatUrl = ext === 'epub' ? book.epubUrl : book.pdfUrl
    if (!formatUrl && book.id <= 0) return

    const key = `${book.uid}:${ext}`
    if (inFlightDownloadsRef.current.has(key)) return
    inFlightDownloadsRef.current.add(key)

    setDownloadingKeys((prev) => {
      const next = new Set(prev)
      next.add(key)
      return next
    })

    try {
      const file = await downloadBookFile(book, ext)
      if (!mountedRef.current) return
      await onImportBook(file, { openAfterImport: false })
    } catch (err) {
      if (mountedRef.current) {
        const detail =
          err instanceof Error && err.message
            ? err.message
            : `Download failed for "${book.title}". Please try again.`
        onNotify(detail, 'error')
      }
    } finally {
      inFlightDownloadsRef.current.delete(key)
      if (mountedRef.current) {
        setDownloadingKeys((prev) => {
          const next = new Set(prev)
          next.delete(key)
          return next
        })
      }
    }
  }

  return (
    <div className="discover-page">
      <div className="discover-inner">
        <div className="discover-head">
          <button type="button" className="lh-text-link" onClick={onBackToShelf}>
            ← My Shelf
          </button>
          <h1>Discover books</h1>
          <p className="discover-sub">
            Free classics from Project Gutenberg and Standard Ebooks — download one and it lands
            straight on your shelf, cover and all.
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
          <button
            type="submit"
            className="lh-btn-ink"
            disabled={loading && query.trim() === committedQuery}
          >
            {loading && query.trim() === committedQuery ? 'Searching…' : 'Search'}
          </button>
        </form>

        <div className="discover-chips" aria-label="Popular searches">
          {POPULAR_SEARCHES.map((term) => {
            const active = committedQuery.toLowerCase() === term.toLowerCase()
            return (
              <button
                key={term}
                type="button"
                className="discover-chip"
                aria-pressed={active}
                onClick={() => {
                  setQuery(term)
                  void runSearch(term)
                }}
              >
                {term}
              </button>
            )
          })}
        </div>

        {error && (
          <div className="discover-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="lh-btn-ghost"
              disabled={loading || loadingMore}
              onClick={handleRetry}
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
          <div className="discover-empty">
            <p>No books matched your search. Try another title or author.</p>
            {committedQuery && (
              <button
                type="button"
                className="lh-btn-ghost"
                onClick={() => {
                  setQuery('')
                  void runSearch('')
                }}
              >
                Show popular classics
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="discover-grid">
              {results.map((book) => {
                const busyEpub = downloadingKeys.has(`${book.uid}:epub`)
                const busyPdf = downloadingKeys.has(`${book.uid}:pdf`)
                const busyBook = busyEpub || busyPdf
                const hasEpub = Boolean(book.epubUrl)
                const hasPdf = Boolean(book.pdfUrl)

                return (
                  <article key={book.uid} className="discover-card">
                    <BookCover cover={book.cover} title={book.title} author={book.authors[0]} />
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
                      {typeof book.downloads === 'number' && book.downloads > 0 && (
                        <p className="discover-downloads">
                          {book.downloads.toLocaleString()} downloads
                        </p>
                      )}
                      <div className="discover-actions">
                        <button
                          type="button"
                          className={`${hasEpub || !hasPdf ? 'lh-btn-ink' : 'lh-btn-ghost'} discover-download-btn`}
                          disabled={busyBook || !hasEpub}
                          data-busy={busyEpub ? 'true' : undefined}
                          title={!hasEpub ? 'EPUB not available for this edition' : undefined}
                          onClick={() => void handleDownload(book, 'epub')}
                        >
                          {busyEpub ? 'Downloading…' : 'EPUB'}
                        </button>
                        <button
                          type="button"
                          className={`${!hasEpub && hasPdf ? 'lh-btn-ink' : 'lh-btn-ghost'} discover-download-btn`}
                          disabled={busyBook || !hasPdf}
                          data-busy={busyPdf ? 'true' : undefined}
                          title={!hasPdf ? 'PDF not available for this edition' : undefined}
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

            {nextUrl && (
              <div className="discover-more-row">
                <button
                  type="button"
                  className="lh-btn-ghost"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                >
                  {loadingMore ? 'Loading…' : 'Load more'}
                </button>
              </div>
            )}
          </>
        )}

        <p className="discover-foot">
          Books are free, public-domain editions from{' '}
          <a href="https://www.gutenberg.org" target="_blank" rel="noreferrer">
            Project Gutenberg
          </a>{' '}
          and{' '}
          <a href="https://standardebooks.org" target="_blank" rel="noreferrer">
            Standard Ebooks
          </a>
          . Downloads go straight into your local library — no account, nothing leaves this device
          afterwards.
        </p>
      </div>
    </div>
  )
}
