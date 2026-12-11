import { useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { Book } from '../types'
import {
  ArrowRightIcon,
  BookOpenIcon,
  ExportIcon,
  FileTextIcon,
  HighlighterIcon,
  ListTreeIcon,
  NotebookPenIcon,
  SearchTextIcon,
} from './icons'

interface LandingPageProps {
  bookCount: number
  hasActiveBook: boolean
  books?: Book[]
  onEnterReader: () => void
  onImportBook: (file: File) => void
  installAvailable: boolean
  onInstall: () => void
}

const FEATURES = [
  {
    Icon: HighlighterIcon,
    title: 'Highlight in four colours',
    body: 'Drag to select any passage and mark it yellow, green, blue, or pink. Click a highlight later to recolour or remove it — the colour choice is always labelled, never colour alone.',
    swatches: true,
  },
  {
    Icon: SearchTextIcon,
    title: 'Define words in context',
    body: 'Double-click any word and its meaning appears right there, explained using the surrounding sentence — from the free dictionary API, or your own AI provider if you add a key.',
  },
  {
    Icon: NotebookPenIcon,
    title: 'Notes that stay attached',
    body: 'Write a note for the page or chapter you are on, link it to a highlight, and jump back to that exact spot from the Notes panel. Edit or delete notes whenever you like.',
  },
  {
    Icon: ListTreeIcon,
    title: 'Contents & page thumbnails',
    body: 'PDF outlines, chapter lists, and a thumbnail strip open in a drawer while you read. Fit-to-page, fit-to-width, zoom, and continuous scroll keep every layout readable.',
  },
  {
    Icon: ExportIcon,
    title: 'Take your highlights with you',
    body: 'Export all highlights for a book as a Markdown file — sorted by page or chapter, ready for your notes app, a study guide, or a blog draft.',
  },
  {
    Icon: BookOpenIcon,
    title: 'Made for reflowable text',
    body: 'EPUB and DOCX books scroll continuously with a contents drawer and A− / A+ text sizing. Your place is saved automatically, per book.',
  },
] as const

const SHORTCUTS: { keys: string[]; action: string; where: string }[] = [
  { keys: ['Double-click'], action: 'Look up the clicked word\u2019s meaning', where: 'Reader' },
  { keys: ['←'], action: 'Previous page (PDF)', where: 'Reader' },
  { keys: ['→'], action: 'Next page (PDF)', where: 'Reader' },
  { keys: ['PgUp', 'PgDn'], action: 'Previous / next page (PDF)', where: 'Reader' },
  { keys: ['Ctrl', '+'], action: 'Zoom in (PDF)', where: 'Reader' },
  { keys: ['Ctrl', '−'], action: 'Zoom out (PDF)', where: 'Reader' },
  { keys: ['Ctrl', '0'], action: 'Reset zoom to your default (PDF)', where: 'Reader' },
  { keys: ['Esc'], action: 'Close definition, highlight editor, or dialogs', where: 'Everywhere' },
]

interface HeroBook {
  title: string
  author: string
  cover?: string
  bg: string
  fg: string
  band: string
}

const SAMPLE_BOOKS: (HeroBook & { gid: number })[] = [
  { gid: 1342, title: 'Pride and Prejudice', author: 'Jane Austen', bg: '#ECEAE4', fg: '#141414', band: '#C8372D' },
  { gid: 11, title: "Alice's Adventures in Wonderland", author: 'Lewis Carroll', bg: '#B3202A', fg: '#F4F2ED', band: '#F4F2ED' },
  { gid: 2701, title: 'Moby Dick', author: 'Herman Melville', bg: '#121212', fg: '#EDEBE6', band: '#BFC6CF' },
  { gid: 345, title: 'Dracula', author: 'Bram Stoker', bg: '#232226', fg: '#EDEBE6', band: '#5B8FD0' },
  { gid: 84, title: 'Frankenstein', author: 'Mary Shelley', bg: '#3E5A49', fg: '#F4F2ED', band: '#C9A0B5' },
  { gid: 1661, title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle', bg: '#383D63', fg: '#F4F2ED', band: '#C6D93B' },
  { gid: 174, title: 'The Picture of Dorian Gray', author: 'Oscar Wilde', bg: '#EFEBE2', fg: '#141414', band: '#D9A42B' },
  { gid: 98, title: 'A Tale of Two Cities', author: 'Charles Dickens', bg: '#2F63A6', fg: '#F4F2ED', band: '#F4F2ED' },
  { gid: 1260, title: 'Jane Eyre', author: 'Charlotte Brontë', bg: '#4C76B6', fg: '#F4F2ED', band: '#F4F2ED' },
  { gid: 768, title: 'Wuthering Heights', author: 'Emily Brontë', bg: '#ECEAE4', fg: '#141414', band: '#2A6FB5' },
  { gid: 120, title: 'Treasure Island', author: 'Robert Louis Stevenson', bg: '#B3202A', fg: '#F4F2ED', band: '#F4F2ED' },
  { gid: 1232, title: 'The Prince', author: 'Niccolò Machiavelli', bg: '#ECEAE4', fg: '#141414', band: '#7A5B3A' },
]

function shuffled<T>(items: T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j] as T, copy[i] as T]
  }
  return copy
}

function AboutBook3D({
  book,
  index,
  onOpen,
}: {
  book: HeroBook
  index: number
  onOpen: () => void
}) {
  const bookRef = useRef<HTMLDivElement>(null)
  const [coverFailed, setCoverFailed] = useState(false)

  function handleMouseMove(event: MouseEvent<HTMLButtonElement>) {
    const el = bookRef.current
    if (!el) return
    const rect = event.currentTarget.getBoundingClientRect()
    const px = (event.clientX - rect.left) / rect.width - 0.5
    const py = (event.clientY - rect.top) / rect.height - 0.5
    el.style.transform = `translateY(-14px) rotateY(${(-16 + px * 52).toFixed(1)}deg) rotateX(${(3 - py * 14).toFixed(1)}deg) scale(1.05)`
  }

  function resetTransform() {
    if (bookRef.current) bookRef.current.style.transform = ''
  }

  return (
    <div
      className="about-book-wrap"
      style={{ animationDelay: `${index * 90}ms`, transform: `rotateZ(${((index % 3) - 1) * 0.8}deg)` }}
    >
      <button
        type="button"
        className="about-book-scene"
        aria-label={`Open your bookshelf — ${book.title}`}
        onClick={onOpen}
        onMouseMove={handleMouseMove}
        onMouseLeave={resetTransform}
        onFocus={() => {
          if (bookRef.current) bookRef.current.style.transform = 'translateY(-14px) rotateY(-10deg) scale(1.05)'
        }}
        onBlur={resetTransform}
      >
        <div
          ref={bookRef}
          className="about-book3d"
          style={{ '--bg': book.bg, '--fg': book.fg, '--band': book.band } as Record<string, string>}
        >
          <div className="about-face about-front">
            {book.cover && !coverFailed ? (
              <img
                src={book.cover}
                alt=""
                className="about-cover-img"
                draggable={false}
                onError={() => setCoverFailed(true)}
              />
            ) : (
              <div className="about-cover-generated">
                <span className="about-band-top" aria-hidden="true" />
                <span className="about-cover-title">{book.title}</span>
                <span className="about-cover-author">{book.author}</span>
              </div>
            )}
          </div>
          <div className="about-face about-spine">
            <i className="about-band">{String(index + 1).padStart(2, '0')}</i>
            <span className="about-spine-title">{book.title}</span>
            <span className="about-spine-author">{book.author}</span>
          </div>
          <div className="about-face about-pages-side" aria-hidden="true" />
          <div className="about-face about-pages-top" aria-hidden="true" />
        </div>
      </button>
    </div>
  )
}

export function LandingPage({
  bookCount,
  hasActiveBook,
  onEnterReader,
  onImportBook,
  installAvailable,
  onInstall,
}: LandingPageProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const openLabel = hasActiveBook
    ? 'Continue reading'
    : bookCount > 0
      ? 'Open your library'
      : 'Open the reader'

  // Random classics on every visit (real Gutenberg covers), independent of
  // whatever is currently on the reader's shelf.
  const heroBooks: HeroBook[] = useMemo(
    () =>
      shuffled(SAMPLE_BOOKS)
        .slice(0, 7)
        .map((b) => ({
          title: b.title,
          author: b.author,
          cover: `https://www.gutenberg.org/cache/epub/${b.gid}/${b.gid}-cover.png`,
          bg: b.bg,
          fg: b.fg,
          band: b.band,
        })),
    [],
  )

  function handleFile(file: File | undefined) {
    if (file) onImportBook(file)
  }

  return (
    <div className="about-page">
      <a className="skip-link" href="#about-main">
        Skip to main content
      </a>
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,application/epub+zip,.pdf,.epub,.docx"
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          handleFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />

      <header className="lh-header about-header">
        <div className="lh-header-bar">
          <a className="lh-brand" href="#top" aria-label="BookwormLens home">
            <svg viewBox="0 0 64 64" aria-hidden="true" className="lh-logo">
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
            <span className="lh-brand-name">BookwormLens</span>
          </a>

          <nav aria-label="About sections" className="lh-nav-mobile">
            <a className="lh-nav-pill" href="#features">Features</a>
            <a className="lh-nav-pill" href="#privacy">Privacy</a>
          </nav>

          <span className="lh-header-spacer" />

          <nav aria-label="About sections" className="lh-nav-desktop">
            <a className="lh-nav-pill" href="#formats">Formats</a>
            <a className="lh-nav-pill" href="#features">Features</a>
            <a className="lh-nav-pill" href="#privacy">Privacy</a>
            <a className="lh-nav-pill" href="#shortcuts">Shortcuts</a>
          </nav>

          <button
            type="button"
            className="lh-btn-ink about-header-cta"
            onClick={onEnterReader}
          >
            {openLabel}
          </button>
        </div>
      </header>

      <main id="about-main" className="about-main">
        <div className="about-wrap">
          {/* ------------------------------ Hero ------------------------------ */}
          <section className="about-hero" id="top" aria-labelledby="hero-heading">
            <p className="about-eyebrow">Local-first · No account · Works offline</p>
            <h1 id="hero-heading">
              Read closely. <em>Keep</em> what matters.
            </h1>
            <p className="about-lede">
              A quiet reading desk for your PDFs, EPUBs, and Word documents. Highlight passages in
              four colours, double-click words for their meaning, and keep notes attached to the
              page — everything stored on this device, in your browser.
            </p>
            <div className="about-cta-row">
              <button type="button" className="lh-btn-ink about-cta-primary" onClick={onEnterReader}>
                {openLabel} <ArrowRightIcon />
              </button>
              <button type="button" className="lh-btn-ghost about-cta-primary" onClick={() => fileRef.current?.click()}>
                Import a book
              </button>
              {installAvailable && (
                <button type="button" className="lh-btn-ghost about-cta-primary" onClick={onInstall}>
                  Install app
                </button>
              )}
            </div>
          </section>

          {/* ------------------------------ 3D shelf ------------------------------ */}
          <section className="about-shelf-section" aria-label="Interactive bookshelf preview">
            <div className="about-shelf-stage">
              {heroBooks.map((book, i) => (
                <AboutBook3D key={`${book.title}-${i}`} book={book} index={i} onOpen={onEnterReader} />
              ))}
            </div>
            <div className="about-shelf-floor" aria-hidden="true" />
            <p className="about-shelf-hint">
              A random shelf from the classics — hover to tilt a book, click to open your library.
            </p>

            <div className="about-proof" aria-label="At a glance">
              <div>
                <strong>3 formats</strong>
                <span>PDF · EPUB · DOCX</span>
              </div>
              <div>
                <strong>0 accounts</strong>
                <span>No sign-up, no sync server</span>
              </div>
              <div>
                <strong>100% on-device</strong>
                <span>Books live in IndexedDB</span>
              </div>
            </div>
          </section>

          {/* ------------------------------ Formats ------------------------------ */}
          <section className="about-section" id="formats" aria-labelledby="formats-heading">
            <div className="about-section-head">
              <p className="about-eyebrow">Formats</p>
              <h2 id="formats-heading">Bring the book you already have</h2>
              <p className="about-section-sub">
                No conversion queue, no upload limits. Import from the shelf and BookwormLens picks
                the right reader for the file — paged for PDFs, flowing text for everything else.
                You can also download free classics straight from the Discover page.
              </p>
            </div>
            <div className="about-card-grid">
              <article className="about-card">
                <span className="about-tag">PDF</span>
                <h3>Paged, exactly as printed</h3>
                <p>
                  Single-page or continuous-scroll viewer with the original layout intact: page
                  jump, fit-to-page and fit-to-width, zoom, embedded contents, and a thumbnail
                  strip for visual flipping.
                </p>
              </article>
              <article className="about-card">
                <span className="about-tag">EPUB</span>
                <h3>Flowing chapters</h3>
                <p>
                  Reflowable EPUBs open as one continuous scroll with a chapter drawer. Highlights
                  anchor to the text itself, so they survive font-size changes.
                </p>
              </article>
              <article className="about-card">
                <span className="about-tag">DOCX</span>
                <h3>Word documents, readable</h3>
                <p>
                  Manuscripts and lecture notes from Word open in the same calm text reader —
                  contents, headings, lists, and tables preserved enough to actually study from.
                </p>
              </article>
            </div>
          </section>

          {/* ------------------------------ Features ------------------------------ */}
          <section className="about-section" id="features" aria-labelledby="features-heading">
            <div className="about-section-head">
              <p className="about-eyebrow">Features</p>
              <h2 id="features-heading">Everything happens at the margin</h2>
              <p className="about-section-sub">
                Drag to select a passage and the colour toolbar appears; double-click a word and
                its meaning opens. Nothing else gets between you and the page.
              </p>
            </div>
            <div className="about-card-grid about-features-grid">
              {FEATURES.map(({ Icon, title, body, ...rest }) => (
                <article className="about-card" key={title}>
                  <span className="about-feature-icon" aria-hidden="true">
                    <Icon />
                  </span>
                  <h3>{title}</h3>
                  <p>{body}</p>
                  {'swatches' in rest && rest.swatches && (
                    <span className="about-feature-swatches" aria-hidden="true">
                      <span style={{ background: 'var(--sw-yellow)' }} />
                      <span style={{ background: 'var(--sw-green)' }} />
                      <span style={{ background: 'var(--sw-blue)' }} />
                      <span style={{ background: 'var(--sw-pink)' }} />
                    </span>
                  )}
                </article>
              ))}
            </div>
          </section>

          {/* ------------------------------ How it works ------------------------------ */}
          <section className="about-section" aria-labelledby="how-heading">
            <div className="about-section-head">
              <p className="about-eyebrow">How it works</p>
              <h2 id="how-heading">From file to finished thoughts in three steps</h2>
            </div>
            <div className="about-steps">
              <div className="about-step">
                <span className="about-step-num" aria-hidden="true">1</span>
                <h3>Import or discover a book</h3>
                <p>
                  Choose a PDF, EPUB, or DOCX — or download a free classic from Discover. Covers,
                  titles, and authors are read from the file when available, and the book goes
                  straight onto your shelf.
                </p>
              </div>
              <div className="about-step">
                <span className="about-step-num" aria-hidden="true">2</span>
                <h3>Read, mark, define</h3>
                <p>
                  Highlight what matters, double-click words without leaving the page, and pin
                  notes to pages and chapters. Your place is remembered for next time.
                </p>
              </div>
              <div className="about-step">
                <span className="about-step-num" aria-hidden="true">3</span>
                <h3>Export &amp; keep</h3>
                <p>
                  Send your highlights out as Markdown, organised by page or chapter — a study
                  sheet, a commonplace book, or raw material for what you write next.
                </p>
              </div>
            </div>
          </section>

          {/* ------------------------------ Privacy ------------------------------ */}
          <section className="about-section" id="privacy" aria-labelledby="privacy-heading">
            <div className="about-privacy-panel">
              <div>
                <p className="about-eyebrow about-eyebrow-dark">Privacy · Local-first</p>
                <h2 id="privacy-heading">Your library never leaves this browser</h2>
                <p>
                  BookwormLens has no account and no server. Books, highlights, and notes live in
                  IndexedDB on this device; deleting a book removes its file and everything
                  attached to it.
                </p>
              </div>
              <ul className="about-privacy-list">
                <li>
                  <strong>Files stay local.</strong> Importing copies the book into browser
                  storage — nothing is uploaded to read.
                </li>
                <li>
                  <strong>Downloads are public-domain.</strong> Discover fetches free classics
                  from Project Gutenberg / Standard Ebooks mirrors; after that, the book is yours
                  offline.
                </li>
                <li>
                  <strong>Definitions are your choice.</strong> The default dictionary needs no
                  key. AI providers (Gemini, OpenAI, Anthropic, or a local OpenAI-compatible
                  endpoint) are optional, and only the selected word and its sentence are sent.
                </li>
                <li>
                  <strong>Keys stay here too.</strong> API keys are kept in this browser&apos;s
                  local storage and sent only to the provider you selected in Settings.
                </li>
                <li>
                  <strong>Works offline once installed.</strong> As an installable PWA in Chrome
                  or Edge, the reader opens without a connection.
                </li>
              </ul>
            </div>
          </section>

          {/* ------------------------------ Shortcuts ------------------------------ */}
          <section className="about-section" id="shortcuts" aria-labelledby="shortcuts-heading">
            <div className="about-section-head">
              <p className="about-eyebrow">Keyboard</p>
              <h2 id="shortcuts-heading">Keep your hands on the keys</h2>
              <p className="about-section-sub">
                The full reader is keyboard operable — every drawer, swatch, note, and dialog can
                be reached and operated without a mouse.
              </p>
            </div>
            <table className="about-kbd-table">
              <thead>
                <tr>
                  <th scope="col">Keys</th>
                  <th scope="col">Works in</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {SHORTCUTS.map((s) => (
                  <tr key={s.action}>
                    <td>
                      {s.keys.map((k) => (
                        <kbd key={k}>{k}</kbd>
                      ))}
                    </td>
                    <td>{s.where}</td>
                    <td>{s.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="about-kbd-note">
              <FileTextIcon /> Text reader: use A− / A+ in the toolbar to resize EPUB and DOCX text.
            </p>
          </section>

          {/* ------------------------------ Closing CTA ------------------------------ */}
          <section className="about-cta" aria-labelledby="cta-heading">
            <h2 id="cta-heading">Your next marginal note is waiting.</h2>
            <p>
              Open the reader and import a book, or continue where you left off. No account, no
              uploads — just you and the page.
            </p>
            <div className="about-cta-row">
              <button type="button" className="lh-btn-ink about-cta-primary" onClick={onEnterReader}>
                {openLabel} <ArrowRightIcon />
              </button>
              <button type="button" className="lh-btn-ghost about-cta-primary" onClick={() => fileRef.current?.click()}>
                Import a book first
              </button>
            </div>
          </section>
        </div>
      </main>

      <footer className="about-footer">
        <div className="about-footer-inner">
          <span>
            <strong>BookwormLens</strong> — a local-first PWA reader for PDF, EPUB, and DOCX.
          </span>
          <span>
            <a href="#formats">Formats</a> · <a href="#privacy">Privacy</a> ·{' '}
            <button type="button" className="about-footer-link" onClick={onEnterReader}>
              Open the reader
            </button>
          </span>
        </div>
      </footer>
    </div>
  )
}
