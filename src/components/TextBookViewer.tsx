import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import type { AnchorRect, Highlight, HighlightColor, TextAnchor } from '../types'
import { HIGHLIGHT_COLORS } from '../types'
import { HighlightToolbar } from './HighlightToolbar'
import { CloseIcon } from './icons'
import type { TextChapter } from '../utils/html'
import { paginateChapterHtml } from '../utils/book-paginate'
import { parseEpub } from '../utils/epub'
import { parseDocx } from '../utils/docx'
import { extractSentenceContext, firstWordOf } from '../utils/text'
import { expandToWordRange, getCaretAtPoint, getWordAtPoint, rangeBetween } from '../utils/word-at-point'
import type { CaretPoint } from '../utils/word-at-point'
import {
  buildNormalizedTextIndex,
  createAnchorFromRange,
  findRangeForAnchor,
  normalizedOffsetFor,
  rangeFromNormalizedOffsets,
  sentenceBounds,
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
  onDefineWord: (word: string, contextSentence: string, anchor: AnchorRect) => void
  onAddNoteFromSelection: (text: string, page: number) => void
  onAddNoteForHighlight?: (highlight: Highlight) => void
  onCopied?: () => void
  focusMode?: boolean
  onEnterFocusMode?: () => void
  onDeleteHighlight: (highlightId: string) => void
  onUpdateHighlightColor: (highlightId: string, color: HighlightColor) => void
}

interface SelectionState {
  text: string
  context: string
  anchor: TextAnchor
  touch?: boolean
  toolbarPos: { x: number; y: number }
}

interface EditingHighlight {
  highlight: Highlight
  position: { x: number; y: number }
}

const EMPTY_HIGHLIGHTS: Highlight[] = []

interface ChapterBodyProps {
  html: string
  highlights: Highlight[]
}

/**
 * Wraps every text-node segment of `range` in its own <mark> for `highlight`.
 * Splitting per text node (instead of surroundContents, which throws when
 * the range partially selects an inline element such as <strong>) handles
 * ranges that begin or end inside inline markup.
 */
function wrapRangeInMarks(body: HTMLElement, range: Range, highlight: Highlight) {
  const segments: { node: Text; start: number; end: number }[] = []
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  let current: Node | null
  while ((current = walker.nextNode())) {
    const node = current as Text
    const start = node === range.startContainer ? range.startOffset : 0
    const end = node === range.endContainer ? range.endOffset : node.length
    if (start < end) segments.push({ node, start, end })
  }
  // Last-to-first so earlier splitText offsets remain valid.
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i]
    if (!seg) continue
    const { node, start, end } = seg
    if (end < node.length) node.splitText(end)
    const mid = start > 0 ? node.splitText(start) : node
    const mark = document.createElement('mark')
    mark.className = `text-highlight hl-${highlight.color}`
    mark.dataset.highlightId = highlight.id
    mark.title = highlight.text
    mid.parentNode?.replaceChild(mark, mid)
    mark.appendChild(mid)
  }
}

/**
 * Memoized chapter body. React re-applies dangerouslySetInnerHTML on every
 * parent re-render (a fresh object literal each render), which replaces the
 * chapter DOM and detaches any nodes an in-progress touch selection anchors
 * to. Memoizing on (html, highlights) keeps the DOM stable across unrelated
 * re-renders (scroll position, selection toolbar state); highlight marks are
 * (re)applied here whenever the chapter's highlights change.
 */
const ChapterBody = memo(function ChapterBody({ html, highlights }: ChapterBodyProps) {
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    // Unwrap existing marks so offsets are computed on clean text.
    body.querySelectorAll('mark[data-highlight-id]').forEach((mark) => {
      mark.replaceWith(...Array.from(mark.childNodes))
    })
    body.normalize()
    if (highlights.length === 0) return
    const index = buildNormalizedTextIndex(body)
    for (const highlight of highlights) {
      if (!highlight.anchor) continue
      const range = findRangeForAnchor(index, highlight.anchor)
      if (!range) continue
      try {
        wrapRangeInMarks(body, range, highlight)
      } catch {
        // Overlapping highlights cannot always be wrapped; skip this one.
      }
    }
  }, [html, highlights])

  return (
    <div
      ref={bodyRef}
      className="text-chapter-body"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
})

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
  onAddNoteFromSelection,
  onAddNoteForHighlight,
  onCopied,
  focusMode = false,
  onEnterFocusMode,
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

  // Focus-mode paginated real-book state
  const focusWrapRef = useRef<HTMLDivElement>(null)
  const focusTouchStartRef = useRef<{ x: number; y: number } | null>(null)
  const focusPinchRef = useRef<{ dist: number; startSize: number } | null>(null)
  const pendingLastPageRef = useRef(false)
  const [focusWrapSize, setFocusWrapSize] = useState({ width: 320, height: 520 })
  const [isSpread, setIsSpread] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.innerWidth > window.innerHeight &&
      window.innerWidth >= 480,
  )
  const [focusBookPage, setFocusBookPage] = useState(0)
  const [turnAnim, setTurnAnim] = useState<{ dir: 'next' | 'prev'; seq: number } | null>(null)

  const focusSpineGap = isSpread ? 48 : 0
  const focusColWidth = isSpread
    ? Math.max(140, (focusWrapSize.width - focusSpineGap) / 2)
    : focusWrapSize.width

  const focusChapterPages = useMemo(() => {
    if (!focusMode) return ['']
    const ch = chapters[currentChapter]
    if (!ch) return ['']
    return paginateChapterHtml(ch.html, chapters.length > 1 ? ch.title : undefined, {
      width: focusColWidth,
      height: focusWrapSize.height,
      fontSize,
    })
  }, [focusMode, chapters, currentChapter, focusColWidth, focusWrapSize.height, fontSize])

  const focusTotalPages = focusChapterPages.length
  const clampedFocusPage = Math.min(focusBookPage, Math.max(0, focusTotalPages - 1))
  const alignedFocusPage = isSpread ? clampedFocusPage - (clampedFocusPage % 2) : clampedFocusPage

  const [prevBlob, setPrevBlob] = useState(bookBlob)
  const [prevFormat, setPrevFormat] = useState(format)
  if (prevBlob !== bookBlob || prevFormat !== format) {
    setPrevBlob(bookBlob)
    setPrevFormat(format)
    setLoading(true)
    setError(null)
    setChapters([])
    setSelection(null)
    setEditing(null)
  }

  /* -------------------------------- Loading ------------------------------- */
  useEffect(() => {
    let cancelled = false
    let objectUrls: string[] = []
    initialScrollDoneRef.current = false

    ;(async () => {
      try {
        if (format === 'epub') {
          const parsed = await parseEpub(bookBlob)
          if (cancelled) {
            for (const url of parsed.objectUrls) URL.revokeObjectURL(url)
            return
          }
          objectUrls = parsed.objectUrls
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

      const chapterEls = container.querySelectorAll<HTMLElement>('[data-chapter-index]')
      let current = 0
      if (chapterEls.length > 0) {
        const threshold = container.getBoundingClientRect().top + 140
        let lo = 0
        let hi = chapterEls.length - 1
        let bestIdx = 0
        while (lo <= hi) {
          const mid = (lo + hi) >> 1
          if (chapterEls[mid].getBoundingClientRect().top <= threshold) {
            bestIdx = mid
            lo = mid + 1
          } else {
            hi = mid - 1
          }
        }
        current = Number(chapterEls[bestIdx]?.dataset.chapterIndex ?? 0)
      }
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
  // Per-chapter highlight lists with stable identities for the memoized
  // ChapterBody components; the marking itself happens inside ChapterBody.
  const highlightsByChapter = useMemo(() => {
    const map = new Map<number, Highlight[]>()
    for (const highlight of highlights) {
      if (!highlight.anchor) continue
      const list = map.get(highlight.anchor.chapterIndex)
      if (list) list.push(highlight)
      else map.set(highlight.anchor.chapterIndex, [highlight])
    }
    return map
  }, [highlights])

  /* ------------------------------- Selection ------------------------------- */
  const pointerDownRef = useRef(false)
  const activePointerIdRef = useRef<number | null>(null)
  const lastPointerTypeRef = useRef<string>('mouse')
  const [touchSelecting, setTouchSelecting] = useState(false)
  const suppressSelectionRef = useRef(0)
  const lastDefineRef = useRef<{ word: string; at: number } | null>(null)
  const tapDownRef = useRef<{ x: number; y: number; t: number } | null>(null)
  const lastTapRef = useRef<{ x: number; y: number; t: number } | null>(null)
  const selectionTimerRef = useRef<number | undefined>(undefined)

  const computeSelection = useCallback((isTouch = false) => {
    const sel = window.getSelection()
    let text = sel?.toString().trim() ?? ''
    if (!sel || !text || sel.isCollapsed || sel.rangeCount === 0) {
      setSelection(null)
      return
    }

    let range = sel.getRangeAt(0)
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

    // Clamp cross-chapter selections to the starting chapter.
    const endParent =
      range.endContainer.nodeType === Node.ELEMENT_NODE
        ? (range.endContainer as Element)
        : range.endContainer.parentElement
    const endSection = endParent?.closest<HTMLElement>('[data-chapter-index]')
    if (endSection && endSection !== section) {
      const clamped = range.cloneRange()
      clamped.setEnd(body, body.childNodes.length)
      range = clamped
      text = range.toString().trim()
      if (!text) {
        setSelection(null)
        return
      }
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
    const halfToolbar = isTouch ? 175 : 130
    setSelection({
      text,
      context: extractSentenceContext(index.text, anchor.quote),
      anchor,
      touch: isTouch,
      toolbarPos: {
        x: Math.min(
          Math.max(centerX, halfToolbar),
          Math.max(halfToolbar, window.innerWidth - halfToolbar),
        ),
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
        if (performance.now() < suppressSelectionRef.current) return
        const sel = window.getSelection()
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return
        const anchor = sel.anchorNode
        const el =
          anchor?.nodeType === Node.ELEMENT_NODE
            ? (anchor as Element)
            : anchor?.parentElement
        if (el?.closest('[data-chapter-index]')) {
          computeSelection(
            lastPointerTypeRef.current === 'touch' || lastPointerTypeRef.current === 'pen',
          )
        }
      }, 180)
    }
    function resetPointer() {
      pointerDownRef.current = false
      activePointerIdRef.current = null
    }
    document.addEventListener('selectionchange', onSelectionChange)
    window.addEventListener('pointerup', resetPointer)
    window.addEventListener('pointercancel', resetPointer)
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange)
      window.removeEventListener('pointerup', resetPointer)
      window.removeEventListener('pointercancel', resetPointer)
      window.clearTimeout(selectionTimerRef.current)
    }
  }, [computeSelection])

  useEffect(() => {
    if (focusMode) {
      /* eslint-disable react-hooks/set-state-in-effect */
      setTocOpen(false)
      setSelection(null)
      setEditing(null)
      setFocusBookPage(0)
      setTurnAnim(null)
      /* eslint-enable react-hooks/set-state-in-effect */
      clearTouchSelection()
    }
  }, [focusMode])

  // Track landscape vs portrait orientation for 2-page open-book spread in focus mode.
  useEffect(() => {
    if (!focusMode) return
    const updateOrientation = () => {
      setIsSpread(window.innerWidth > window.innerHeight && window.innerWidth >= 480)
    }
    updateOrientation()
    window.addEventListener('resize', updateOrientation)
    window.addEventListener('orientationchange', updateOrientation)
    return () => {
      window.removeEventListener('resize', updateOrientation)
      window.removeEventListener('orientationchange', updateOrientation)
    }
  }, [focusMode])

  // Measure the focus-mode page viewport (width + height) for sentence-bounded pagination.
  useEffect(() => {
    if (!focusMode) return
    const wrap = focusWrapRef.current
    if (!wrap) return
    const measure = () => {
      const w = wrap.clientWidth
      const h = wrap.clientHeight
      if (w > 0 && h > 0) {
        setFocusWrapSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }))
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [focusMode, isSpread, chapters.length])

  useEffect(() => {
    if (!focusMode || !pendingLastPageRef.current) return
    pendingLastPageRef.current = false
    const lastIdx = isSpread
      ? focusTotalPages - 1 - ((focusTotalPages - 1) % 2)
      : focusTotalPages - 1
    setFocusBookPage(Math.max(0, lastIdx))
  }, [focusMode, isSpread, focusTotalPages, currentChapter])

  const triggerTurn = useCallback((dir: 'next' | 'prev') => {
    setTurnAnim((prev) => ({ dir, seq: (prev?.seq ?? 0) + 1 }))
  }, [])

  const turnFocusPage = useCallback(
    (dir: 'next' | 'prev') => {
      const step = isSpread ? 2 : 1
      const cur = isSpread ? focusBookPage - (focusBookPage % 2) : focusBookPage
      if (dir === 'next') {
        if (cur + step < focusTotalPages) {
          setFocusBookPage(cur + step)
          triggerTurn('next')
        } else if (currentChapter + 1 < chapters.length) {
          pendingLastPageRef.current = false
          setFocusBookPage(0)
          setCurrentChapterBoth(currentChapter + 1)
          triggerTurn('next')
        }
      } else {
        if (cur - step >= 0) {
          setFocusBookPage(cur - step)
          triggerTurn('prev')
        } else if (cur > 0) {
          setFocusBookPage(0)
          triggerTurn('prev')
        } else if (currentChapter > 0) {
          pendingLastPageRef.current = true
          setCurrentChapterBoth(currentChapter - 1)
          triggerTurn('prev')
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isSpread, focusBookPage, focusTotalPages, currentChapter, chapters.length, triggerTurn],
  )

  useEffect(() => {
    if (!focusMode) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        turnFocusPage('next')
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        turnFocusPage('prev')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusMode, turnFocusPage])

  function noteDefine(word: string): boolean {
    const now = performance.now()
    if (lastDefineRef.current?.word === word && now - lastDefineRef.current.at < 900) return true
    lastDefineRef.current = { word, at: now }
    suppressSelectionRef.current = now + 900
    return false
  }

  function openDefinition(rawText: string, context: string, anchor: AnchorRect) {
    const word = firstWordOf(rawText)
    const duplicate = noteDefine(word)
    window.getSelection()?.removeAllRanges()
    setSelection(null)
    setEditing(null)
    clearTouchSelection()
    if (duplicate) return
    onDefineWord(word, context, anchor)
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
    openDefinition(hit.word, context, hit.rect)
  }

  const longPressTimerRef = useRef<number | undefined>(undefined)
  const touchSelectRef = useRef<{
    pointerId: number
    wordStart: CaretPoint
    wordEnd: CaretPoint
    container: HTMLElement
    cleanup: () => void
  } | null>(null)

  useEffect(() => {
    return () => {
      window.clearTimeout(longPressTimerRef.current)
      touchSelectRef.current?.cleanup()
      touchSelectRef.current = null
    }
  }, [])

  function clearTouchSelection() {
    touchSelectRef.current?.cleanup()
    touchSelectRef.current = null
    setTouchSelecting(false)
  }

  /**
   * Long-press then drag selection (touch), mirroring the PDF reader.
   * Synchronous per-move application (rAF is deferred during touch scroll
   * gestures); the last applied range is snapshotted and restored on
   * pointerup if the browser cleared the DOM selection first.
   */
  function startTouchSelection(clientX: number, clientY: number, pointerId: number) {
    const container = scrollRef.current
    if (!container) return
    const caret = getCaretAtPoint(clientX, clientY, container)
    if (!caret) return
    clearTouchSelection()

    const sel = window.getSelection()
    if (!sel) return
    sel.removeAllRanges()
    const wordRange = expandToWordRange(caret)
    if (wordRange) sel.addRange(wordRange)
    setTouchSelecting(true)

    const wordStart: CaretPoint = wordRange
      ? { node: wordRange.startContainer as Text, offset: wordRange.startOffset }
      : caret
    const wordEnd: CaretPoint = wordRange
      ? { node: wordRange.endContainer as Text, offset: wordRange.endOffset }
      : caret
    let lastRange: Range | null = wordRange ? wordRange.cloneRange() : null
    let downPointerId: number | null = pointerId
    const applyAt = (x: number, y: number) => {
      const next = getCaretAtPoint(x, y, container)
      if (!next) return
      const beforeWord =
        next.node === wordStart.node
          ? next.offset < wordStart.offset
          : (next.node.compareDocumentPosition(wordStart.node) &
              Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      const range = rangeBetween(beforeWord ? wordEnd : wordStart, next)
      if (!range) return
      const current = window.getSelection()
      current?.removeAllRanges()
      current?.addRange(range)
      lastRange = range.cloneRange()
    }
    const onMove = (moveEvent: PointerEvent) => {
      if (downPointerId === null || moveEvent.pointerId !== downPointerId) return
      moveEvent.preventDefault()
      applyAt(moveEvent.clientX, moveEvent.clientY)
    }
    const onContextMenu = (ctxEvent: Event) => {
      ctxEvent.preventDefault()
    }
    const onDown = (downEvent: PointerEvent) => {
      if (downPointerId === null) downPointerId = downEvent.pointerId
    }
    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== downPointerId) return
      downPointerId = null
      const liveSel = window.getSelection()
      if ((!liveSel || liveSel.isCollapsed || !liveSel.toString().trim()) && lastRange) {
        liveSel?.removeAllRanges()
        liveSel?.addRange(lastRange.cloneRange())
      }
      computeSelection(true)
    }
    const onTouchMove = (touchEvent: TouchEvent) => {
      touchEvent.preventDefault()
      const t = touchEvent.changedTouches[0]
      if (t && downPointerId !== null) applyAt(t.clientX, t.clientY)
    }
    const cleanup = () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('contextmenu', onContextMenu, true)
    }
    touchSelectRef.current = { pointerId, wordStart, wordEnd, container, cleanup }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('touchmove', onTouchMove, { passive: false })
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('contextmenu', onContextMenu, true)
  }

  function handlePointerDown(event: ReactPointerEvent) {
    if (activePointerIdRef.current !== null) return
    activePointerIdRef.current = event.pointerId
    lastPointerTypeRef.current = event.pointerType
    pointerDownRef.current = true
    tapDownRef.current = { x: event.clientX, y: event.clientY, t: performance.now() }
    if (touchSelectRef.current) return
    if (event.pointerType === 'touch' || event.pointerType === 'pen') {
      const { clientX, clientY, pointerId } = event
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = window.setTimeout(() => {
        if (activePointerIdRef.current === pointerId) {
          startTouchSelection(clientX, clientY, pointerId)
        }
      }, 450)
    }
  }

  function handlePointerMove(event: ReactPointerEvent) {
    if (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) return
    if (touchSelectRef.current) return
    const down = tapDownRef.current
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 28) {
      window.clearTimeout(longPressTimerRef.current)
    }
  }

  function handlePointerCancel(event: ReactPointerEvent) {
    if (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) return
    activePointerIdRef.current = null
    pointerDownRef.current = false
    tapDownRef.current = null
    lastTapRef.current = null
    window.clearTimeout(longPressTimerRef.current)
  }

  function handlePointerUp(event: ReactPointerEvent) {
    if (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) return
    activePointerIdRef.current = null
    pointerDownRef.current = false
    window.clearTimeout(longPressTimerRef.current)
    if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return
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
        const mr = markEl?.getBoundingClientRect()
        openDefinition(
          highlight.text,
          context,
          mr
            ? { left: mr.left, top: mr.top, right: mr.right, bottom: mr.bottom }
            : { left: event.clientX, top: event.clientY, right: event.clientX, bottom: event.clientY },
        )
      } else if (
        !(event.target as Element).closest?.('button, input, select, textarea, img')
      ) {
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
    clearTouchSelection()
  }

  function handleNoteFromSelection() {
    if (!selection) return
    onAddNoteFromSelection(selection.text, selection.anchor.chapterIndex + 1)
    window.getSelection()?.removeAllRanges()
    setSelection(null)
    clearTouchSelection()
  }

  function handleDoneSelection() {
    clearTouchSelection()
    window.getSelection()?.removeAllRanges()
    setSelection(null)
  }

  function expandSelectionToSentence() {
    if (!selection || !scrollRef.current) return
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return
    const range = sel.getRangeAt(0)
    const parent =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement
    const section = parent?.closest<HTMLElement>('[data-chapter-index]')
    const body = section?.querySelector<HTMLElement>('.text-chapter-body')
    if (!body) return
    const index = buildNormalizedTextIndex(body)
    const start = normalizedOffsetFor(index, range.startContainer, range.startOffset, 'start')
    const end = normalizedOffsetFor(index, range.endContainer, range.endOffset, 'end')
    const bounds = sentenceBounds(index.text, start, end)
    const expanded = rangeFromNormalizedOffsets(index, bounds.start, bounds.end)
    if (!expanded) return
    sel.removeAllRanges()
    sel.addRange(expanded)
    computeSelection(selection.touch)
  }

  async function copySelectionText() {
    if (!selection) return
    const text = selection.text
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.focus()
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    onCopied?.()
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
    openDefinition(text, context, {
      left: rangeRect.left,
      top: rangeRect.top,
      right: rangeRect.right,
      bottom: rangeRect.bottom,
    })
  }

  function handleClick(event: ReactMouseEvent) {
    const target = event.target as Element
    const mark = target.closest?.('mark[data-highlight-id]')
    if (!mark) return
    const id = (mark as HTMLElement).dataset.highlightId
    const highlight = highlights.find((h) => h.id === id)
    if (!highlight) return
    if (performance.now() < suppressSelectionRef.current) return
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
          <button
            type="button"
            className="btn btn-sm focus-mode-btn"
            onClick={onEnterFocusMode}
            aria-label="Focus mode"
            title="Focus mode — hide everything but the book"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 9V4h5" />
              <path d="M20 4h-5" />
              <path d="M4 15v5h5" />
              <path d="M20 20h-5" />
            </svg>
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

        {focusMode ? (
          <div className="book-focus-viewport">
            <article
              className={`book-focus-page${isSpread ? ' is-spread' : ''}`}
              onTouchStart={(e) => {
                if (e.touches.length === 2) {
                  const a = e.touches[0]
                  const b = e.touches[1]
                  if (a && b) {
                    focusPinchRef.current = {
                      dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
                      startSize: fontSize,
                    }
                    focusTouchStartRef.current = null
                  }
                  return
                }
                if (e.touches.length === 1 && !focusPinchRef.current) {
                  const t = e.touches[0]
                  if (t) focusTouchStartRef.current = { x: t.clientX, y: t.clientY }
                }
              }}
              onTouchMove={(e) => {
                if (e.touches.length !== 2 || !focusPinchRef.current) return
                const a = e.touches[0]
                const b = e.touches[1]
                if (!a || !b || focusPinchRef.current.dist <= 0) return
                const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
                const ratio = dist / focusPinchRef.current.dist
                setFontSize(Math.min(28, Math.max(13, Math.round(focusPinchRef.current.startSize * ratio))))
              }}
              onTouchEnd={(e) => {
                if (focusPinchRef.current) {
                  if (e.touches.length < 2) focusPinchRef.current = null
                  return
                }
                const start = focusTouchStartRef.current
                focusTouchStartRef.current = null
                if (!start) return
                const t = e.changedTouches[0]
                if (!t) return
                const dx = t.clientX - start.x
                const dy = t.clientY - start.y
                if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                  turnFocusPage(dx < 0 ? 'next' : 'prev')
                }
              }}
              onClick={(e) => {
                const sel = window.getSelection()
                if (sel && !sel.isCollapsed && sel.toString().trim()) return
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                const relX = (e.clientX - rect.left) / rect.width
                if (relX < 0.22) turnFocusPage('prev')
                else if (relX > 0.78) turnFocusPage('next')
              }}
              onMouseUp={handleMouseUp}
              onDoubleClick={handleDoubleClick}
            >
              {isSpread && <div className="book-focus-spine" aria-hidden="true" />}
              {turnAnim && (
                <div
                  key={turnAnim.seq}
                  className={`book-turn-leaf ${isSpread ? `spread-${turnAnim.dir}` : `single-${turnAnim.dir}`}`}
                  onAnimationEnd={() => setTurnAnim(null)}
                  aria-hidden="true"
                />
              )}
              <header className="book-focus-header">
                <span className="book-focus-header-title">
                  {chapters[currentChapter]?.title ?? fallbackTitle}
                </span>
                <span>
                  {chapters.length > 1 ? `Ch. ${currentChapter + 1}/${chapters.length}` : ''}
                </span>
              </header>
              <div className="book-focus-spread-grid" ref={focusWrapRef}>
                <div
                  className="book-focus-leaf"
                  data-chapter-index={currentChapter}
                  style={{ fontSize }}
                >
                  <ChapterBody
                    html={focusChapterPages[alignedFocusPage] ?? ''}
                    highlights={highlightsByChapter.get(currentChapter) ?? EMPTY_HIGHLIGHTS}
                  />
                </div>
                {isSpread && (
                  <div
                    className="book-focus-leaf"
                    data-chapter-index={currentChapter}
                    style={{ fontSize }}
                  >
                    {alignedFocusPage + 1 < focusTotalPages ? (
                      <ChapterBody
                        html={focusChapterPages[alignedFocusPage + 1] ?? ''}
                        highlights={highlightsByChapter.get(currentChapter) ?? EMPTY_HIGHLIGHTS}
                      />
                    ) : null}
                  </div>
                )}
              </div>
              <footer className="book-focus-footer">
                <span>
                  {isSpread
                    ? `Page ${alignedFocusPage + 1}`
                    : `Page ${alignedFocusPage + 1} of ${focusTotalPages}`}
                </span>
                <span>
                  {isSpread && alignedFocusPage + 2 <= focusTotalPages
                    ? `Page ${alignedFocusPage + 2} of ${focusTotalPages} · `
                    : isSpread
                      ? `of ${focusTotalPages} · `
                      : ''}
                  {Math.round(
                    ((currentChapter +
                      Math.min(focusTotalPages, alignedFocusPage + (isSpread ? 2 : 1)) /
                        focusTotalPages) /
                      Math.max(1, chapters.length)) *
                      100,
                  )}
                  %
                </span>
              </footer>
            </article>
            <div className="focus-zoom-bar" role="group" aria-label="Text zoom controls">
              <button
                type="button"
                disabled={fontSize <= 13}
                onClick={() => setFontSize((s) => Math.max(13, s - 1))}
                aria-label="Decrease text size"
              >
                A−
              </button>
              <span>{fontSize}px</span>
              <button
                type="button"
                disabled={fontSize >= 28}
                onClick={() => setFontSize((s) => Math.min(28, s + 1))}
                aria-label="Increase text size"
              >
                A+
              </button>
            </div>
          </div>
        ) : (
          <div
            className="pdf-scroll text-book-scroll"
            style={touchSelecting ? { touchAction: 'none' } : undefined}
            ref={scrollRef}
            onScroll={handleScroll}
            onMouseUp={handleMouseUp}
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
          >
            <div className="text-book-inner" style={{ fontSize }}>
              {chapters.map((chapter, i) => (
                <section key={i} className="text-chapter" data-chapter-index={i}>
                  {chapters.length > 1 && <h2 className="text-chapter-title">{chapter.title}</h2>}
                  <ChapterBody
                    html={chapter.html}
                    highlights={highlightsByChapter.get(i) ?? EMPTY_HIGHLIGHTS}
                  />
                </section>
              ))}
            </div>
          </div>
        )}
      </div>

      {selection && (
        <HighlightToolbar
          position={selection.toolbarPos}
          onHighlight={handleHighlight}
          onNote={handleNoteFromSelection}
          onExpandSentence={selection.touch ? expandSelectionToSentence : undefined}
          onCopy={selection.touch ? () => void copySelectionText() : undefined}
          onDone={selection.touch ? handleDoneSelection : undefined}
        />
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
            className="toolbar-action"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onAddNoteForHighlight?.(activeEditing.highlight)
              setEditing(null)
            }}
          >
            Note
          </button>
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
