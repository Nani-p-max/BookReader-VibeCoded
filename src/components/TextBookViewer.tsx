import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import type { Highlight, HighlightColor, TextAnchor } from '../types'
import { HIGHLIGHT_COLORS } from '../types'
import { HighlightToolbar } from './HighlightToolbar'
import { CloseIcon } from './icons'
import type { TextChapter } from '../utils/html'
import { parseEpub } from '../utils/epub'
import { parseDocx } from '../utils/docx'
import { extractSentenceContext, firstWordOf } from '../utils/text'
import { expandToWordRange, getCaretAtPoint, getWordAtPoint, rangeBetween } from '../utils/word-at-point'
import type { CaretPoint } from '../utils/word-at-point'
import {
  buildNormalizedTextIndex,
  createAnchorFromRange,
  findRangeForAnchor,
} from '../utils/text-anchor'

interface TextBookViewerProps {
  bookBlob: Blob
  format: 'epub' | 'docx'
  fallbackTitle: string
  bookId: string
  /** 1-based chapter number (the shared "page" for reflowable books) */
  page: number
  highlights: Highlight[]
  onLocationChange: (chapterPage: number) => void
  onAddHighlight: (highlight: Omit<Highlight, 'id' | 'createdAt'>) => void
  onDefineWord: (word: string, contextSentence: string, position: { x: number; y: number }) => void
  onAddNoteFromSelection: (text: string, page: number) => void
  onDeleteHighlight: (highlightId: string) => void
  onUpdateHighlightColor: (highlightId: string, color: HighlightColor) => void
}

interface SelectionState {
  text: string
  context: string
  anchor: TextAnchor
  toolbarPos: { x: number; y: number }
}

interface EditingHighlight {
  highlight: Highlight
  position: { x: number; y: number }
}

export default function TextBookViewer({
  bookBlob,
  format,
  fallbackTitle,
  bookId,
  page,
  highlights,
  onLocationChange,
  onAddHighlight,
  onDefineWord,
  onDeleteHighlight,
  onUpdateHighlightColor,
}: TextBookViewerProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const progressRef = useRef<HTMLSpanElement>(null)
  const scrollRafRef = useRef<number | undefined>(undefined)
  const currentChapterRef = useRef(Math.max(0, page - 1))
  const initialScrollDoneRef = useRef(false)

  const [chapters, setChapters] = useState<TextChapter[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [currentChapter, setCurrentChapter] = useState(() => Math.max(0, page - 1))
  // Chapter list shown by default while reading (no in-reader book list);
  // closed by default on narrow screens where it would overlay the page.
  const [tocOpen, setTocOpen] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 900,
  )
  const [selection, setSelection] = useState<SelectionState | null>(null)
  const [editing, setEditing] = useState<EditingHighlight | null>(null)
  const [fontSize, setFontSize] = useState(18)

  /* -------------------------------- Loading ------------------------------- */
  useEffect(() => {
    let cancelled = false
    let objectUrls: string[] = []

    ;(async () => {
      try {
        if (format === 'epub') {
          const parsed = await parseEpub(bookBlob)
          objectUrls = parsed.objectUrls
          if (cancelled) return
          setChapters(parsed.chapters)
        } else {
          const parsed = await parseDocx(bookBlob, fallbackTitle)
          if (cancelled) return
          setChapters(parsed.chapters)
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load this book')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
      for (const url of objectUrls) URL.revokeObjectURL(url)
    }
    // fallbackTitle is only a chapter-title fallback; reload only on file change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookBlob, format])

  /* --------------------------- Scroll position --------------------------- */
  function setCurrentChapterBoth(index: number, notify = true) {
    currentChapterRef.current = index
    setCurrentChapter(index)
    if (notify) onLocationChange(index + 1)
  }

  const scrollToChapter = useCallback((index: number, smooth = false) => {
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-chapter-index="${index}"]`)
      ?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' })
  }, [])

  // Initial position + external jumps (e.g. clicking a note/hightlight).
  useEffect(() => {
    if (chapters.length === 0) return
    const target = Math.min(Math.max(0, page - 1), chapters.length - 1)
    if (!initialScrollDoneRef.current) {
      initialScrollDoneRef.current = true
      if (target !== currentChapterRef.current) currentChapterRef.current = target
      setCurrentChapter(target)
      requestAnimationFrame(() => scrollToChapter(target))
      return
    }
    if (target !== currentChapterRef.current) {
      currentChapterRef.current = target
      setCurrentChapter(target)
      requestAnimationFrame(() => scrollToChapter(target))
    }
  }, [page, chapters, scrollToChapter])

  function handleScroll() {
    if (scrollRafRef.current !== undefined) return
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = undefined
      const container = scrollRef.current
      if (!container) return

      const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight)
      const fraction = Math.min(1, Math.max(0, container.scrollTop / maxScroll))
      if (progressRef.current) {
        progressRef.current.textContent = `${Math.round(fraction * 100)}% read`
      }

      const containerTop = container.getBoundingClientRect().top
      let current = 0
      container.querySelectorAll<HTMLElement>('[data-chapter-index]').forEach((el) => {
        if (el.getBoundingClientRect().top <= containerTop + 140) {
          current = Number(el.dataset.chapterIndex ?? 0)
        }
      })
      if (current !== currentChapterRef.current) {
        setCurrentChapterBoth(current)
      }
    })
  }

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== undefined) cancelAnimationFrame(scrollRafRef.current)
    }
  }, [])

  /* ------------------------- Highlight application ------------------------- */
  useEffect(() => {
    const container = scrollRef.current
    if (!container || chapters.length === 0) return

    container.querySelectorAll<HTMLElement>('[data-chapter-index]').forEach((section) => {
      const body = section.querySelector<HTMLElement>('.text-chapter-body')
      if (!body) return
      const chapterIndex = Number(section.dataset.chapterIndex ?? 0)

      // Unwrap existing marks so offsets are computed on clean text.
      body.querySelectorAll('mark[data-highlight-id]').forEach((mark) => {
        mark.replaceWith(...Array.from(mark.childNodes))
      })
      body.normalize()

      const chapterHighlights = highlights.filter(
        (h) => h.anchor && h.anchor.chapterIndex === chapterIndex,
      )
      if (chapterHighlights.length === 0) return

      const index = buildNormalizedTextIndex(body)
      for (const highlight of chapterHighlights) {
        if (!highlight.anchor) continue
        const range = findRangeForAnchor(index, highlight.anchor)
        if (!range) continue
        try {
          const mark = document.createElement('mark')
          mark.className = `text-highlight hl-${highlight.color}`
          mark.dataset.highlightId = highlight.id
          mark.title = highlight.text
          range.surroundContents(mark)
        } catch {
          // Overlapping highlights cannot always be wrapped; skip this one.
        }
      }
    })
  }, [chapters, highlights])

  /* ------------------------------- Selection ------------------------------- */
  const pointerDownRef = useRef(false)
  const suppressSelectionRef = useRef(0)
  const lastDefineRef = useRef<{ word: string; at: number } | null>(null)
  const tapDownRef = useRef<{ x: number; y: number; t: number } | null>(null)
  const lastTapRef = useRef<{ x: number; y: number; t: number } | null>(null)
  const selectionTimerRef = useRef<number | undefined>(undefined)

  const computeSelection = useCallback(() => {
    const sel = window.getSelection()
    const text = sel?.toString().trim() ?? ''
    if (!sel || !text || sel.isCollapsed || sel.rangeCount === 0) {
      setSelection(null)
      return
    }

    const range = sel.getRangeAt(0)
    const parent =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement
    const section = parent?.closest<HTMLElement>('[data-chapter-index]')
    const body = section?.querySelector<HTMLElement>('.text-chapter-body')
    if (!section || !body) {
      setSelection(null)
      return
    }

    const chapterIndex = Number(section.dataset.chapterIndex ?? 0)
    const index = buildNormalizedTextIndex(body)
    const anchor = createAnchorFromRange(index, range, chapterIndex)
    if (!anchor.quote.trim()) {
      setSelection(null)
      return
    }

    const rangeRect = range.getBoundingClientRect()
    const centerX = rangeRect.left + rangeRect.width / 2
    setSelection({
      text,
      context: extractSentenceContext(index.text, anchor.quote),
      anchor,
      toolbarPos: {
        x: Math.max(130, Math.min(centerX, window.innerWidth - 130)),
        y: Math.max(70, rangeRect.top - 8),
      },
    })
  }, [])

  function handleMouseUp() {
    computeSelection()
  }

  // Touch selections are adjusted via native handles AFTER finger-up;
  // track selectionchange (debounced, pointer released) like the PDF reader.
  useEffect(() => {
    function onSelectionChange() {
      if (pointerDownRef.current) return
      window.clearTimeout(selectionTimerRef.current)
      selectionTimerRef.current = window.setTimeout(() => {
        if (Date.now() < suppressSelectionRef.current) return
        const sel = window.getSelection()
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return
        const anchor = sel.anchorNode
        const el =
          anchor?.nodeType === Node.ELEMENT_NODE
            ? (anchor as Element)
            : anchor?.parentElement
        if (el?.closest('[data-chapter-index]')) computeSelection()
      }, 180)
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange)
      window.clearTimeout(selectionTimerRef.current)
    }
  }, [computeSelection])

  function noteDefine(word: string): boolean {
    const now = Date.now()
    if (lastDefineRef.current?.word === word && now - lastDefineRef.current.at < 900) return true
    lastDefineRef.current = { word, at: now }
    suppressSelectionRef.current = now + 900
    return false
  }

  function openDefinition(rawText: string, context: string, clientX: number, clientY: number) {
    const word = firstWordOf(rawText)
    if (noteDefine(word)) return
    window.getSelection()?.removeAllRanges()
    setSelection(null)
    setEditing(null)
    onDefineWord(word, context, {
      x: Math.max(130, Math.min(clientX, window.innerWidth - 130)),
      y: Math.max(70, clientY - 8),
    })
  }

  function chapterBodyText(chapterIndex: number): string {
    const section = scrollRef.current?.querySelector<HTMLElement>(
      `[data-chapter-index="${chapterIndex}"]`,
    )
    const body = section?.querySelector<HTMLElement>('.text-chapter-body')
    return body ? buildNormalizedTextIndex(body).text : ''
  }

  function defineWordAtPoint(clientX: number, clientY: number) {
    if (!scrollRef.current) return
    const hit = getWordAtPoint(clientX, clientY, scrollRef.current)
    if (!hit) return

    const parent = hit.node.parentElement
    const section = parent?.closest<HTMLElement>('[data-chapter-index]')
    const body = section?.querySelector<HTMLElement>('.text-chapter-body')
    const context = body
      ? extractSentenceContext(buildNormalizedTextIndex(body).text, hit.word)
      : hit.word
    openDefinition(hit.word, context, clientX, clientY)
  }

  const longPressTimerRef = useRef<number | undefined>(undefined)
  const touchSelectRef = useRef<{
    caret: CaretPoint
    container: HTMLElement
    cleanup: () => void
  } | null>(null)

  /** Long-press then drag selection (touch), mirroring the PDF reader. */
  function startTouchSelection(clientX: number, clientY: number) {
    const container = scrollRef.current
    if (!container) return
    const caret = getCaretAtPoint(clientX, clientY, container)
    if (!caret) return

    const sel = window.getSelection()
    if (!sel) return
    sel.removeAllRanges()
    const wordRange = expandToWordRange(caret)
    if (wordRange) sel.addRange(wordRange)

    const anchor: CaretPoint = wordRange
      ? { node: wordRange.startContainer as Text, offset: wordRange.startOffset }
      : caret
    const onMove = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault()
      const next = getCaretAtPoint(moveEvent.clientX, moveEvent.clientY, container)
      if (!next) return
      const range = rangeBetween(anchor, next)
      if (!range) return
      const current = window.getSelection()
      current?.removeAllRanges()
      current?.addRange(range)
    }
    const onContextMenu = (ctxEvent: Event) => {
      ctxEvent.preventDefault()
    }
    const onUp = () => {
      cleanup()
      touchSelectRef.current = null
      computeSelection()
    }
    const onTouchMove = (touchEvent: TouchEvent) => {
      touchEvent.preventDefault()
    }
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('contextmenu', onContextMenu, true)
    }
    touchSelectRef.current = { caret: anchor, container, cleanup }
    window.addEventListener('touchmove', onTouchMove, { passive: false })
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('contextmenu', onContextMenu, true)
  }

  function handlePointerDown(event: ReactPointerEvent) {
    pointerDownRef.current = true
    tapDownRef.current = { x: event.clientX, y: event.clientY, t: performance.now() }
    if (event.pointerType === 'touch') {
      const { clientX, clientY } = event
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = window.setTimeout(() => {
        startTouchSelection(clientX, clientY)
      }, 450)
    }
  }

  function handlePointerMove(event: ReactPointerEvent) {
    if (touchSelectRef.current) return
    const down = tapDownRef.current
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 28) {
      window.clearTimeout(longPressTimerRef.current)
    }
  }

  function handlePointerUp(event: ReactPointerEvent) {
    pointerDownRef.current = false
    window.clearTimeout(longPressTimerRef.current)
    if (event.pointerType !== 'touch') return
    const down = tapDownRef.current
    if (!down) return
    const now = performance.now()
    const isTap =
      now - down.t < 350 &&
      Math.hypot(event.clientX - down.x, event.clientY - down.y) < 14
    if (!isTap) {
      lastTapRef.current = null
      return
    }
    const last = lastTapRef.current
    lastTapRef.current = { x: event.clientX, y: event.clientY, t: now }
    if (
      last &&
      now - last.t < 500 &&
      Math.hypot(event.clientX - last.x, event.clientY - last.y) < 30
    ) {
      // Double-tap on an existing highlight defines its word too.
      const markEl = (event.target as Element).closest?.('mark[data-highlight-id]')
      const highlightId = markEl ? (markEl as HTMLElement).dataset.highlightId : undefined
      const highlight = highlightId ? highlights.find((h) => h.id === highlightId) : undefined
      if (highlight) {
        const context = extractSentenceContext(
          chapterBodyText(highlight.anchor?.chapterIndex ?? 0),
          highlight.text,
        )
        openDefinition(highlight.text, context, event.clientX, event.clientY)
      } else {
        defineWordAtPoint(event.clientX, event.clientY)
      }
    }
  }

  function handleHighlight(color: HighlightColor) {
    if (!selection) return
    onAddHighlight({
      bookId,
      page: selection.anchor.chapterIndex + 1,
      text: selection.text,
      color,
      rects: [],
      anchor: selection.anchor,
    })
    window.getSelection()?.removeAllRanges()
    setSelection(null)
  }

  /** Double-click: show the word's meaning immediately, clearing the
   *  native selection so the word returns to its crisp rendered state. */
  function handleDoubleClick(event: ReactMouseEvent) {
    const target = event.target as Element
    if (target.closest?.('mark[data-highlight-id]')) return

    const sel = window.getSelection()
    const text = sel?.toString().trim() ?? ''
    if (!sel || !text || sel.isCollapsed) return

    const parent =
      sel.anchorNode?.nodeType === Node.ELEMENT_NODE
        ? (sel.anchorNode as Element)
        : sel.anchorNode?.parentElement
    const section = parent?.closest<HTMLElement>('[data-chapter-index]')
    const body = section?.querySelector<HTMLElement>('.text-chapter-body')
    const context = body
      ? extractSentenceContext(buildNormalizedTextIndex(body).text, text)
      : text

    const rangeRect = sel.getRangeAt(0).getBoundingClientRect()
    const centerX = rangeRect.left + rangeRect.width / 2
    openDefinition(text, context, centerX, rangeRect.top)
  }

  function handleClick(event: ReactMouseEvent) {
    const target = event.target as Element
    const mark = target.closest?.('mark[data-highlight-id]')
    if (!mark) return
    const id = (mark as HTMLElement).dataset.highlightId
    const highlight = highlights.find((h) => h.id === id)
    if (!highlight) return
    setSelection(null)
    setEditing({
      highlight,
      position: {
        x: Math.max(110, Math.min(event.clientX, window.innerWidth - 110)),
        y: Math.max(70, event.clientY - 10),
      },
    })
  }

  const activeEditing = editing

  if (loading) {
    return (
      <div className="pdf-viewer pdf-viewer--loading" role="status">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading book…</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="pdf-viewer pdf-viewer--error" role="alert">
        <div className="error-icon" aria-hidden="true">⚠</div>
        <p>Error loading book</p>
        <p className="error-message">{error}</p>
      </div>
    )
  }

  const currentTitle = chapters[currentChapter]?.title

  return (
    <div className="pdf-viewer">
      <div className="pdf-toolbar">
        <div className="page-controls">
          <button
            type="button"
            className={`btn btn-sm ${tocOpen ? 'btn-active' : ''}`}
            onClick={() => setTocOpen((open) => !open)}
            title="Chapters"
            aria-pressed={tocOpen}
            aria-label="Toggle chapter contents"
          >
            <span aria-hidden="true">☰</span> Contents
          </button>
          <span className="text-current-chapter">
            Chapter {Math.min(currentChapter + 1, chapters.length)} of {chapters.length}
            {currentTitle ? ` · ${currentTitle}` : ''}
          </span>
          <span className="page-progress" ref={progressRef} />
        </div>

        <div className="zoom-controls">
          <button
            type="button"
            className="btn btn-sm"
            disabled={fontSize <= 14}
            onClick={() => setFontSize((s) => Math.max(14, s - 1))}
            aria-label="Decrease text size"
          >
            A−
          </button>
          <span>{fontSize}px</span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={fontSize >= 26}
            onClick={() => setFontSize((s) => Math.min(26, s + 1))}
            aria-label="Increase text size"
          >
            A+
          </button>
        </div>
      </div>

      <div className="pdf-viewer-body">
        {tocOpen && (
          <aside className="viewer-drawer">
            <div className="drawer-header">
              <h3>Contents</h3>
              <button
                type="button"
                className="drawer-close"
                onClick={() => setTocOpen(false)}
                aria-label="Close contents"
              >
                <CloseIcon />
              </button>
            </div>
            <ul className="toc-list">
              {chapters.map((chapter, i) => (
                <li key={i}>
                  <button
                    type="button"
                    className={`toc-item ${i === currentChapter ? 'active' : ''}`}
                    onClick={() => {
                      scrollToChapter(i, true)
                      setCurrentChapterBoth(i)
                    }}
                  >
                    <span className="toc-title">{chapter.title}</span>
                    <span className="toc-page">{i + 1}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        )}

        <div
          className="pdf-scroll text-book-scroll"
          ref={scrollRef}
          onScroll={handleScroll}
          onMouseUp={handleMouseUp}
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerMove={handlePointerMove}
        >
          <div className="text-book-inner" style={{ fontSize }}>
            {chapters.map((chapter, i) => (
              <section key={i} className="text-chapter" data-chapter-index={i}>
                {chapters.length > 1 && <h2 className="text-chapter-title">{chapter.title}</h2>}
                <div
                  className="text-chapter-body"
                  dangerouslySetInnerHTML={{ __html: chapter.html }}
                />
              </section>
            ))}
          </div>
        </div>
      </div>

      {selection && (
        <HighlightToolbar position={selection.toolbarPos} onHighlight={handleHighlight} />
      )}

      {activeEditing && (
        <div
          className="highlight-editor"
          role="dialog"
          aria-label="Edit highlight"
          style={{ left: activeEditing.position.x, top: activeEditing.position.y }}
        >
          <div className="toolbar-colors">
            {HIGHLIGHT_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className={`color-btn color-${color} ${activeEditing.highlight.color === color ? 'selected-color' : ''}`}
                title={`Recolour to ${color}`}
                aria-label={`Recolour highlight to ${color}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onUpdateHighlightColor(activeEditing.highlight.id, color)
                  setEditing(null)
                }}
              />
            ))}
          </div>
          <div className="toolbar-divider" />
          <button
            type="button"
            className="toolbar-action toolbar-action-danger"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onDeleteHighlight(activeEditing.highlight.id)
              setEditing(null)
            }}
          >
            Delete
          </button>
          <button
            type="button"
            className="toolbar-action"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setEditing(null)}
          >
            Close
          </button>
        </div>
      )}
    </div>
  )
}
