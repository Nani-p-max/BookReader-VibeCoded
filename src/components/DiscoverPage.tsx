import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { downloadBookFile, type DownloadableBook } from '../utils/download-book'

interface DiscoverPageProps {
  onImportBook: (file: File, opts?: { openAfterImport?: boolean }) => Promise<boolean>
  onBackToShelf: () => void
  onNotify: (message: string, kind?: 'error' | 'success') => void
}

interface GutendexBook {
  id: number
  title: string
  authors: { name: string }[]
  subjects?: string[]
  download_count?: number
  formats: Record<string, string>
}

interface GutendexResponse {
  results: GutendexBook[]
  next: string | null
}

const CURATED: DownloadableBook[] = [
  { id: 1342, title: 'Pride and Prejudice', authors: ['Austen, Jane'] },
  { id: 11, title: "Alice's Adventures in Wonderland", authors: ['Carroll, Lewis'] },
  { id: 84, title: 'Frankenstein; or, The Modern Prometheus', authors: ['Shelley, Mary Wollstonecraft'] },
  { id: 1661, title: 'The Adventures of Sherlock Holmes', authors: ['Doyle, Arthur Conan'] },
  { id: 2701, title: 'Moby Dick; or, The Whale', authors: ['Melville, Herman'] },
  { id: 345, title: 'Dracula', authors: ['Stoker, Bram'] },
  { id: 174, title: 'The Picture of Dorian Gray', authors: ['Wilde, Oscar'] },
  { id: 98, title: 'A Tale of Two Cities', authors: ['Dickens, Charles'] },
]

const POPULAR_SEARCHES = ['Jane Austen', 'Sherlock Holmes', 'Science fiction', 'Philosophy', 'Mark Twain', 'Poetry']

/** "Austen, Jane" -> "Jane Austen" for display. */
function displayAuthor(name: string): string {
  if (name.includes(',')) {
    const [last, rest] = name.split(',').map((s) => s.trim())
    return `${rest} ${last}`.trim()
  }
  return name
}

function toDownloadable(book: GutendexBook): DownloadableBook & { epubUrl?: string; pdfUrl?: string; cover?: string; subjects: string[]; downloads?: number } {
  const epubKey = Object.keys(book.formats).find((k) => k.startsWith('text/epub'))
  const pdfKey = Object.keys(book.formats).find((k) => k.startsWith('application/pdf'))
  return {
    id: book.id,
    title: book.title,
    authors: book.authors.map((a) => a.name),
    epubUrl: epubKey ? book.formats[epubKey] : undefined,
    pdfUrl: pdfKey ? book.formats[pdfKey] : undefined,
    cover: book.formats['image/jpeg'],
    subjects: book.subjects ?? [],
    downloads: book.download_count,
  }
}

type BookWithExtras = ReturnType<typeof toDownloadable>

export function DiscoverPage({ onImportBook, onBackToShelf, onNotify }: DiscoverPageProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<BookWithExtras[]>([])
  const [nextUrl, setNextUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [usingCurated, setUsingCurated] = useState(false)
  const requestIdRef = useRef(0)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const searchOpenLibrary = useCallback(async (term: string): Promise<BookWithExtras[]> => {
    const q = term.trim() || 'classic literature'
    const params = new URLSearchParams({
      q,
      fields: 'title,author_name,cover_i,subject',
      limit: '24',
    })
    const response = await fetch(`https://openlibrary.org/search.json?${params.toString()}`, {
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) throw new Error('Open Library search failed')
    const data = (await response.json()) as {
      docs?: { title?: string; author_name?: string[]; cover_i?: number; subject?: string[] }[]
    }
    return (data.docs ?? [])
      .filter((d) => d.title)
      .map((d, i) => ({
        id: -(i + 1),
        title: d.title as string,
        authors: d.author_name ?? [],
        cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : undefined,
        subjects: d.subject ?? [],
        downloads: undefined,
      }))
  }, [])

  const fetchBooks = useCallback(async (url: string, append: boolean, term = '') => {
    const requestId = ++requestIdRef.current
    if (append) setLoadingMore(true)
    else setLoading(true)
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) throw new Error(`Catalog request failed (${response.status})`)
      const data = (await response.json()) as GutendexResponse
      if (requestId !== requestIdRef.current) return
      const mapped = data.results.map(toDownloadable)
      setResults((prev) => {
        if (!append) return mapped
        const seen = new Set(prev.map((b) => b.id))
        return [...prev, ...mapped.filter((b) => !seen.has(b.id))]
      })
      setNextUrl(data.next)
      setError(null)
      setUsingCurated(false)
    } catch {
      if (requestId !== requestIdRef.current) return
      if (!append) {
        try {
          const olResults = await searchOpenLibrary(term)
          if (olResults.length > 0 && requestId === requestIdRef.current) {
            setResults(olResults)
            setNextUrl(null)
            setUsingCurated(false)
            setError('Project Gutenberg catalog is unreachable right now — showing Open Library results instead.')
            return
          }
          throw new Error('no results')
        } catch {
          if (requestId !== requestIdRef.current) return
          setUsingCurated(true)
          setResults(
            CURATED.map((b) => ({ ...b, subjects: [], downloads: undefined, cover: undefined })),
          )
          setNextUrl(null)
          setError('Could not reach the online catalogs. Showing a few classics you can still download.')
        }
      } else {
        setError('Could not load more books. Please try again.')
      }
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }, [searchOpenLibrary])

  const search = useCallback(
    (term: string, append = false) => {
      const params = new URLSearchParams({ languages: 'en', page: '1' })
      if (term.trim()) params.set('search', term.trim())
      else params.set('sort', 'popular')
      void fetchBooks(`https://gutendex.com/books/?${params.toString()}`, append, term)
    },
    [fetchBooks],
  )

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      search('')
    })
    return () => cancelAnimationFrame(frame)
  }, [search])

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault()
    search(query)
  }

  async function handleDownload(book: BookWithExtras, ext: 'epub' | 'pdf') {
    const key = `${book.id}-${ext}`
    setDownloadingId(key)
    try {
      const file = await downloadBookFile(book, ext)
      await onImportBook(file, { openAfterImport: false })
    } catch {
      if (mountedRef.current) {
        onNotify(`Download failed for "${book.title}". Please try again.`)
      }
    } finally {
      if (mountedRef.current) setDownloadingId(null)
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
                search(term)
              }}
            >
              {term}
            </button>
          ))}
        </div>

        {error && (
          <div className="discover-error" role="alert">
            <span>{error}</span>
            {!usingCurated && (
              <button type="button" className="lh-btn-ghost" onClick={() => search(query)}>
                Retry
              </button>
            )}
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
              {results.map((book) => {
                const busyEpub = downloadingId === `${book.id}-epub`
                const busyPdf = downloadingId === `${book.id}-pdf`
                const busy = busyEpub || busyPdf
                return (
                  <article key={book.id} className="discover-card">
                    <div className="discover-cover">
                      {book.cover ? (
                        <img src={book.cover} alt="" loading="lazy" />
                      ) : (
                        <div className="discover-cover-generated">
                          <span className="discover-cover-title">{book.title}</span>
                          <span className="discover-cover-author">{book.authors[0] ? displayAuthor(book.authors[0]) : ''}</span>
                        </div>
                      )}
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
                      {typeof book.downloads === 'number' && book.downloads > 0 && (
                        <p className="discover-downloads">
                          {book.downloads.toLocaleString()} downloads
                        </p>
                      )}
                      <div className="discover-actions">
                        <button
                          type="button"
                          className="lh-btn-ink discover-download-btn"
                          disabled={busy}
                          onClick={() => void handleDownload(book, 'epub')}
                        >
                          {busyEpub ? 'Downloading…' : 'EPUB'}
                        </button>
                        {book.pdfUrl && (
                          <button
                            type="button"
                            className="lh-btn-ghost discover-download-btn"
                            disabled={busy}
                            onClick={() => void handleDownload(book, 'pdf')}
                          >
                            {busyPdf ? 'Downloading…' : 'PDF'}
                          </button>
                        )}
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
                  onClick={() => void fetchBooks(nextUrl, true)}
                >
                  {loadingMore ? 'Loading…' : 'Load more'}
                </button>
              </div>
            )}
          </>
        )}

        <p className="discover-foot">
          Books are free, public-domain editions from{' '}
          <a href="https://www.gutenberg.org" target="_blank" rel="noreferrer">Project Gutenberg</a>{' '}
          and <a href="https://standardebooks.org" target="_blank" rel="noreferrer">Standard Ebooks</a>.
          Downloads go straight into your local library — no account, nothing leaves this device
          afterwards.
        </p>
      </div>
    </div>
  )
}
