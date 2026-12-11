import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, MouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { getDocument, GlobalWorkerOptions, TextLayer } from 'pdfjs-dist'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import type { AnchorRect, Highlight, HighlightColor, HighlightRect } from '../types'
import { HIGHLIGHT_COLORS } from '../types'
import { HighlightToolbar } from './HighlightToolbar'
import { CloseIcon } from './icons'
import { extractSentenceContext, firstWordOf } from '../utils/text'
import { toNormalizedRects } from '../utils/rects'
import { expandToWordRange, getCaretAtPoint, getWordAtPoint, rangeBetween } from '../utils/word-at-point'
import {
  buildNormalizedTextIndex,
  normalizedOffsetFor,
  rangeFromNormalizedOffsets,
  sentenceBounds,
} from '../utils/text-anchor'
import type { CaretPoint } from '../utils/word-at-point'
import 'pdfjs-dist/web/pdf_viewer.css'

GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

interface PdfViewerProps {
  pdfBlob: Blob
  bookId: string
  page: number
  highlights: Highlight[]
  onPageChange: (page: number) => void
  onAddHighlight: (highlight: Omit<Highlight, 'id' | 'createdAt'>) => void
  onDefineWord: (word: string, contextSentence: string, anchor: AnchorRect) => void
  onAddNoteFromSelection: (text: string, page: number) => void
  onAddNoteForHighlight?: (highlight: Highlight) => void
  onCopied?: () => void
  focusMode?: boolean
  onEnterFocusMode?: () => void
  onDeleteHighlight: (highlightId: string) => void
  onUpdateHighlightColor: (highlightId: string, color: HighlightColor) => void
  defaultColor?: HighlightColor
  initialZoom?: number
}

interface SelectionState {
  text: string
  rects: HighlightRect[]
  page: number
  touch?: boolean
  toolbarPos: { x: number; y: number }
}

type ReaderMode = 'single' | 'continuous'

const EMPTY_HIGHLIGHTS: Highlight[] = []

interface EditingHighlight {
  highlight: Highlight
  position: { x: number; y: number }
}

interface TocItem {
  title: string
  page: number
  depth: number
}

type FitMode = 'custom' | 'fitWidth' | 'fitPage'
type DrawerPanel = 'toc' | 'thumbs' | null

const HIGHLIGHT_COLORS_RGBA: Record<HighlightColor, string> = {
  yellow: 'rgba(255, 213, 64, 0.5)',
  green: 'rgba(127, 176, 105, 0.48)',
  blue: 'rgba(94, 168, 211, 0.48)',
  pink: 'rgba(239, 143, 181, 0.48)',
}

const MIN_SCALE = 0.4
const MAX_SCALE = 3

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value))
}

interface RawOutlineNode {
  title: string
  dest: unknown
  items?: RawOutlineNode[]
}

async function resolveOutlinePage(doc: PDFDocumentProxy, rawDest: unknown): Promise<number | null> {
  try {
    let dest: unknown = rawDest
    if (typeof dest === 'string') dest = await doc.getDestination(dest)
    if (!Array.isArray(dest) || dest.length === 0) return null
    const ref = dest[0]
    if (typeof ref === 'number') return ref + 1
    if (ref && typeof ref === 'object') {
      const pageIndex = await doc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0])
      return pageIndex + 1
    }
    return null
  } catch {
    return null
  }
}

async function flattenOutline(
  doc: PDFDocumentProxy,
  nodes: RawOutlineNode[],
  depth: number,
  out: TocItem[],
): Promise<void> {
  for (const node of nodes) {
    const page = await resolveOutlinePage(doc, node.dest)
    if (page !== null) out.push({ title: node.title, page, depth })
    if (node.items && node.items.length > 0) {
      await flattenOutline(doc, node.items, depth + 1, out)
    }
  }
}

const PageThumb = memo(function PageThumb({
  doc,
  pageNumber,
  active,
  onClick,
}: {
  doc: PDFDocumentProxy
  pageNumber: number
  active: boolean
  onClick: (page: number) => void
}) {
  const wrapRef = useRef<HTMLButtonElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    let task: RenderTask | null = null
    ;(async () => {
      try {
        const page = await doc.getPage(pageNumber)
        if (cancelled) return
        const canvas = canvasRef.current
        if (!canvas) return
        const base = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: 160 / base.width })
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        const context = canvas.getContext('2d')
        if (!context) return
        task = page.render({ canvasContext: context, viewport, canvas })
        await task.promise
      } catch {
        // Thumbnails are decorative; ignore individual failures.
      }
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [doc, pageNumber, visible])

  return (
    <button
      ref={wrapRef}
      type="button"
      className={`page-thumb ${active ? 'active' : ''}`}
      onClick={() => onClick(pageNumber)}
    >
      <canvas ref={canvasRef} className="page-thumb-canvas" />
      <span className="page-thumb-label">{pageNumber}</span>
    </button>
  )
})

/**
 * One page in continuous-scroll mode. Renders lazily when it approaches the
 * viewport (IntersectionObserver rooted at the scroll container) and releases
 * its canvas/text-layer DOM when scrolled far away to bound memory usage.
 */
const ContinuousPageView = memo(function ContinuousPageView({
  doc,
  pageNumber,
  scale,
  assumedPtSize,
  pageHighlightsList,
  defaultColor,
  scrollRootRef,
  onTextExtracted,
  onPageMouseUp,
  onPageDoubleClick,
  onPagePointerDown,
  onPagePointerUp,
  onPagePointerMove,
  onPagePointerCancel,
  selecting,
  onHighlightClick,
  forceRender = false,
  extraClassName,
}: {
  doc: PDFDocumentProxy
  pageNumber: number
  scale: number
  assumedPtSize: { width: number; height: number }
  pageHighlightsList: Highlight[]
  defaultColor: HighlightColor
  selecting?: boolean
  scrollRootRef: { current: HTMLDivElement | null }
  onTextExtracted: (page: number, text: string) => void
  onPageMouseUp: (page: number, container: HTMLElement) => void
  onPageDoubleClick: (page: number, target: Element) => void
  onPagePointerDown: (event: ReactPointerEvent, page: number) => void
  onPagePointerUp: (event: ReactPointerEvent, page: number) => void
  onPagePointerMove: (event: ReactPointerEvent) => void
  onPagePointerCancel: (event: ReactPointerEvent) => void
  onHighlightClick: (event: MouseEvent, highlight: Highlight) => void
  forceRender?: boolean
  extraClassName?: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textLayerRef = useRef<HTMLDivElement>(null)
  const renderTaskRef = useRef<RenderTask | null>(null)
  const [inView, setInView] = useState(forceRender)
  const [actualSize, setActualSize] = useState<{ width: number; height: number } | null>(null)
  const shouldRender = forceRender || inView

  useEffect(() => {
    if (forceRender) return
    const el = containerRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        const isIntersecting = entries[0]?.isIntersecting ?? false
        setInView(isIntersecting)
      },
      { root: scrollRootRef.current, rootMargin: '1200px 0px', threshold: 0 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [scrollRootRef, forceRender])

  useEffect(() => {
    const canvasEl = canvasRef.current
    const textEl = textLayerRef.current
    if (!shouldRender) {
      if (canvasEl) {
        canvasEl.width = 0
        canvasEl.height = 0
      }
      if (textEl) textEl.innerHTML = ''
      return
    }
    let cancelled = false
    let task: RenderTask | null = null
    ;(async () => {
      try {
        const pdfPage = await doc.getPage(pageNumber)
        if (cancelled) return
        const canvas = canvasRef.current
        const textLayer = textLayerRef.current
        const context = canvas?.getContext('2d')
        if (!canvas || !textLayer || !context) return

        const viewport = pdfPage.getViewport({ scale })
        canvas.width = viewport.width
        canvas.height = viewport.height
        setActualSize((prev) =>
          prev?.width === viewport.width && prev?.height === viewport.height
            ? prev
            : { width: viewport.width, height: viewport.height },
        )

        textLayer.innerHTML = ''
        textLayer.className = 'textLayer custom-text-layer'
        textLayer.style.width = `${viewport.width}px`
        textLayer.style.height = `${viewport.height}px`

        task = pdfPage.render({ canvasContext: context, viewport, canvas })
        renderTaskRef.current = task
        await task.promise
        if (cancelled) return
        const textContent = await pdfPage.getTextContent()
        if (cancelled) return
        onTextExtracted(
          pageNumber,
          textContent.items.map((item) => ('str' in item ? item.str : '')).join(' '),
        )
        textLayer.style.setProperty('--total-scale-factor', String(scale))
        textLayer.style.setProperty('--scale-round-x', '1px')
        textLayer.style.setProperty('--scale-round-y', '1px')
        const textLayerInstance = new TextLayer({
          textContentSource: textContent,
          container: textLayer,
          viewport,
        })
        await textLayerInstance.render()
      } catch {
        // Rendering was cancelled (zoom/doc changed) — ignore.
      }
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [doc, pageNumber, scale, shouldRender, onTextExtracted])

  const width = actualSize?.width ?? (assumedPtSize.width > 0 ? assumedPtSize.width * scale : undefined)
  const height =
    actualSize?.height ?? (assumedPtSize.height > 0 ? assumedPtSize.height * scale : undefined)

  return (
    <div
      ref={containerRef}
      className={`page-container continuous-page${extraClassName ? ` ${extraClassName}` : ''}`}
      data-pdf-page={pageNumber}
      style={{ width, height, touchAction: selecting ? 'none' : undefined }}
      onMouseUp={() => {
        if (containerRef.current) onPageMouseUp(pageNumber, containerRef.current)
      }}
      onDoubleClick={(e) => onPageDoubleClick(pageNumber, e.target as Element)}
      onPointerDown={(e) => onPagePointerDown(e, pageNumber)}
      onPointerUp={(e) => onPagePointerUp(e, pageNumber)}
      onPointerMove={onPagePointerMove}
      onPointerCancel={onPagePointerCancel}
    >
      <canvas ref={canvasRef} className="pdf-canvas" />
      <div ref={textLayerRef} className="text-layer custom-text-layer" />
      <div className="highlight-layer">
        {pageHighlightsList.flatMap((highlight) =>
          highlight.rects.map((rect, i) => (
            <div
              key={`${highlight.id}-${i}`}
              className="highlight-rect"
                    data-highlight-id={highlight.id}
              title={`${highlight.text} — click to edit`}
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.width * 100}%`,
                height: `${rect.height * 100}%`,
                backgroundColor: HIGHLIGHT_COLORS_RGBA[highlight.color || defaultColor],
              }}
              onMouseUp={(e) => e.stopPropagation()}
              onClick={(e) => onHighlightClick(e, highlight)}
            />
          )),
        )}
      </div>
      {!actualSize && <div className="continuous-page-loading">{pageNumber}</div>}
    </div>
  )
})

export default function PdfViewer({
  pdfBlob,
  bookId,
  page,
  highlights,
  onPageChange,
  onAddHighlight,
  onDefineWord,
  onAddNoteFromSelection,
  onAddNoteForHighlight,
  onCopied,
  focusMode = false,
  onEnterFocusMode,
  onDeleteHighlight,
  onUpdateHighlightColor,
  defaultColor = 'yellow',
  initialZoom = 1.4,
}: PdfViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textLayerRef = useRef<HTMLDivElement>(null)
  const pageContainerRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const renderTaskRef = useRef<RenderTask | null>(null)
  const pageTextRef = useRef('')

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null)
  const [totalPages, setTotalPages] = useState(0)
  const [toc, setToc] = useState<TocItem[]>([])
  const [customScale, setCustomScale] = useState(initialZoom)
  const [fitMode, setFitMode] = useState<FitMode>(() =>
    typeof window !== 'undefined' && window.innerWidth < 820 ? 'fitWidth' : 'custom',
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selection, setSelection] = useState<SelectionState | null>(null)
  const [editing, setEditing] = useState<EditingHighlight | null>(null)
  const [pageSize, setPageSize] = useState({ width: 0, height: 0 })
  const [pagePtSize, setPagePtSize] = useState({ width: 0, height: 0 })
  const [assumedPtSize, setAssumedPtSize] = useState({ width: 0, height: 0 })
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 })
  // The pages list (thumbnails) is shown by default while reading — the
  // in-reader book list was removed in favour of My Shelf. On narrow
  // screens the drawer would overlay the page, so it starts closed there.
  const [drawer, setDrawer] = useState<DrawerPanel>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 900 ? 'thumbs' : null,
  )
  const [readerMode, setReaderMode] = useState<ReaderMode>('continuous')
  const lastSyncedPageRef = useRef(0)
  const continuousScrollRafRef = useRef<number | undefined>(undefined)
  const pageTextsRef = useRef(new Map<number, string>())
  const onTextExtracted = useCallback((pageNum: number, text: string) => {
    pageTextsRef.current.set(pageNum, text)
  }, [])
  const highlightsByPage = useMemo(() => {
    const map = new Map<number, Highlight[]>()
    for (const highlight of highlights) {
      const list = map.get(highlight.page)
      if (list) list.push(highlight)
      else map.set(highlight.page, [highlight])
    }
    return map
  }, [highlights])

  // Reset per-book state when the underlying file changes. Adjusting state
  // during render is the React-endorsed alternative to a syncing effect.
  const [prevBlob, setPrevBlob] = useState(pdfBlob)
  if (prevBlob !== pdfBlob) {
    setPrevBlob(pdfBlob)
    setLoading(true)
    setError(null)
    setPdfDoc(null)
    setTotalPages(0)
    setToc([])
    setSelection(null)
    setEditing(null)
    setDrawer(null)
    setPageSize({ width: 0, height: 0 })
    setPagePtSize({ width: 0, height: 0 })
    setAssumedPtSize({ width: 0, height: 0 })
  }

  const [prevInitialZoom, setPrevInitialZoom] = useState(initialZoom)
  if (prevInitialZoom !== initialZoom) {
    setPrevInitialZoom(initialZoom)
    setFitMode('custom')
    setCustomScale(initialZoom)
  }

  // Effective scale: derived from fit mode + container size during render.
  // In continuous mode "fit page" behaves as fit-width (pages stack vertically).
  // In landscape focus mode, two pages sit side-by-side in an open-book spread.
  const isFocusSpread =
    focusMode && containerSize.width > containerSize.height && containerSize.width >= 480
  const spreadLeftPage = isFocusSpread ? (page % 2 === 0 ? Math.max(1, page - 1) : page) : page
  const spreadRightPage =
    isFocusSpread && spreadLeftPage + 1 <= totalPages ? spreadLeftPage + 1 : null

  const fitBaseSize = pagePtSize.width > 0 ? pagePtSize : assumedPtSize
  const fitScale =
    fitBaseSize.width > 0 && containerSize.width > 0
      ? clampScale(
          isFocusSpread
            ? Math.min(
                Math.max(200, containerSize.width - 36) / (fitBaseSize.width * 2),
                Math.max(160, containerSize.height - 28) / fitBaseSize.height,
              )
            : fitMode === 'fitWidth' || readerMode === 'continuous'
              ? Math.max(200, containerSize.width - 48) / fitBaseSize.width
              : Math.min(
                  Math.max(200, containerSize.width - 48) / fitBaseSize.width,
                  Math.max(200, containerSize.height - 48) / fitBaseSize.height,
                ),
        )
      : null
  const scale = fitMode === 'custom' ? customScale : (fitScale ?? customScale)

  /* ------------------------------ Load PDF ------------------------------ */
  useEffect(() => {
    let cancelled = false
    let doc: PDFDocumentProxy | null = null

    pageTextsRef.current.clear()
    pageTextRef.current = ''
    lastSyncedPageRef.current = 1

    ;(async () => {
      try {
        const data = await pdfBlob.arrayBuffer()
        doc = await getDocument({ data }).promise
        if (cancelled) {
          await doc.destroy().catch(() => undefined)
          return
        }
        setPdfDoc(doc)
        setTotalPages(doc.numPages)
        // Avoid building thousands of thumbnail buttons for huge books.
        if (doc.numPages > 400) setDrawer(null)
        try {
          const firstPage = await doc.getPage(1)
          const base = firstPage.getViewport({ scale: 1 })
          if (!cancelled) setAssumedPtSize({ width: base.width, height: base.height })
        } catch {
          // Placeholder sizing is best-effort.
        }
        try {
          const outline = (await doc.getOutline()) as RawOutlineNode[] | null
          if (!cancelled && outline && outline.length > 0) {
            const flat: TocItem[] = []
            await flattenOutline(doc, outline, 0, flat)
            if (!cancelled) setToc(flat)
          }
        } catch {
          // Outline is optional.
        }
      } catch (err) {
        if (!cancelled) {
          setTotalPages(0)
          setError(err instanceof Error ? err.message : 'Failed to load PDF')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
      if (doc) void doc.destroy().catch(() => undefined)
    }
  }, [pdfBlob])

  /* --------------------------- Container size --------------------------- */
  useEffect(() => {
    const scrollEl = scrollRef.current
    if (!scrollEl) return
    const update = () => setContainerSize({ width: scrollEl.clientWidth, height: scrollEl.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(scrollEl)
    return () => observer.disconnect()
    // `loading` matters: on first mount the spinner replaces the scroll
    // container, so the observer must re-attach once it actually exists —
    // otherwise containerSize stays 0 and Fit Width/height never apply.
  }, [drawer, readerMode, loading])

  /* ------------------------------ Zoom/fit ------------------------------ */
  const zoomBy = useCallback(
    (delta: number) => {
      setFitMode('custom')
      setCustomScale(clampScale(Math.round((scale + delta) * 10) / 10))
    },
    [scale],
  )

  /* ------------------------------ Rendering ------------------------------ */
  const renderSeqRef = useRef(0)
  const renderPage = useCallback(async () => {
    if (!pdfDoc || readerMode !== 'single' || isFocusSpread || !canvasRef.current || !textLayerRef.current) return
    const seq = ++renderSeqRef.current
    if (renderTaskRef.current) renderTaskRef.current.cancel()

    try {
      const pdfPage = await pdfDoc.getPage(page)
      if (seq !== renderSeqRef.current) return
      const viewport = pdfPage.getViewport({ scale })
      const baseViewport = pdfPage.getViewport({ scale: 1 })
      setPagePtSize((prev) =>
        prev.width === baseViewport.width && prev.height === baseViewport.height
          ? prev
          : { width: baseViewport.width, height: baseViewport.height },
      )

      const canvas = canvasRef.current
      const textLayer = textLayerRef.current
      const context = canvas.getContext('2d')
      if (!context) return

      canvas.width = viewport.width
      canvas.height = viewport.height
      setPageSize({ width: viewport.width, height: viewport.height })

      textLayer.innerHTML = ''
      textLayer.className = 'textLayer custom-text-layer'
      textLayer.style.width = `${viewport.width}px`
      textLayer.style.height = `${viewport.height}px`

      const renderTask = pdfPage.render({ canvasContext: context, viewport, canvas })
      renderTaskRef.current = renderTask
      await renderTask.promise
      if (seq !== renderSeqRef.current) return

      const textContent = await pdfPage.getTextContent()
      if (seq !== renderSeqRef.current) return
      pageTextRef.current = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
      // pdf.js v5 sizes text-layer spans via --total-scale-factor (set by the
      // full viewer on .page elements). Without it, span font sizes are
      // invalid and selection boxes drift away from the rendered glyphs.
      textLayer.style.setProperty('--total-scale-factor', String(scale))
      textLayer.style.setProperty('--scale-round-x', '1px')
      textLayer.style.setProperty('--scale-round-y', '1px')
      const textLayerInstance = new TextLayer({
        textContentSource: textContent,
        container: textLayer,
        viewport,
      })
      await textLayerInstance.render()
    } catch {
      // Rendering was cancelled (page/scale changed) or failed mid-flight.
    }
  }, [pdfDoc, readerMode, isFocusSpread, page, scale])

  useEffect(() => {
    if (!pdfDoc || readerMode !== 'single' || isFocusSpread) return
    // Render after paint so the canvas/text-layer refs have final layout.
    const frame = requestAnimationFrame(() => {
      void renderPage()
    })
    return () => cancelAnimationFrame(frame)
  }, [pdfDoc, readerMode, isFocusSpread, renderPage])

  /* ------------------------------ Selection ------------------------------ */
  const pointerDownRef = useRef(false)
  const activePointerIdRef = useRef<number | null>(null)
  const lastPointerTypeRef = useRef<string>('mouse')
  const [touchSelecting, setTouchSelecting] = useState(false)
  const pageRef = useRef(page)
  const suppressSelectionRef = useRef(0)
  const suppressClickRef = useRef(false)
  const lastDefineRef = useRef<{ word: string; at: number } | null>(null)
  const tapDownRef = useRef<{ x: number; y: number; t: number } | null>(null)
  const lastTapRef = useRef<{ x: number; y: number; t: number; page: number } | null>(null)
  const selectionTimerRef = useRef<number | undefined>(undefined)

  const handleSelectionMouseUp = useCallback((selectedPage: number, container: HTMLElement, isTouch = false) => {
    const sel = window.getSelection()
    const text = sel?.toString().trim() ?? ''
    if (!sel || !text || sel.isCollapsed) {
      setSelection(null)
      return
    }

    const range = sel.getRangeAt(0)
    const rects = toNormalizedRects(
      Array.from(range.getClientRects()),
      container.getBoundingClientRect(),
    )
      .map((r) => {
        const x = Math.max(0, Math.min(1, r.x))
        const y = Math.max(0, Math.min(1, r.y))
        return {
          x,
          y,
          width: Math.max(0, Math.min(1, r.x + r.width) - x),
          height: Math.max(0, Math.min(1, r.y + r.height) - y),
        }
      })
      .filter((r) => r.width > 0 && r.height > 0)
    if (rects.length === 0) {
      setSelection(null)
      return
    }

    const rangeRect = range.getBoundingClientRect()
    const centerX = rangeRect.left + rangeRect.width / 2
    const halfToolbar = isTouch ? 175 : 130
    setSelection({
      text,
      rects,
      page: selectedPage,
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
    if (pageContainerRef.current) handleSelectionMouseUp(page, pageContainerRef.current)
  }

  // Touch selections are adjusted via native handles AFTER finger-up, so
  // mouseup alone misses them. Track selectionchange (debounced, and only
  // while no pointer is down) and recompute the toolbar from the live selection.
  useEffect(() => {
    pageRef.current = page
  }, [page])

  useEffect(() => {
    function onSelectionChange() {
      if (pointerDownRef.current) return
      window.clearTimeout(selectionTimerRef.current)
      selectionTimerRef.current = window.setTimeout(() => {
        if (performance.now() < suppressSelectionRef.current) return
        const sel = window.getSelection()
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return
        const anchor = sel.anchorNode
        if (!anchor) return
        const el =
          anchor.nodeType === Node.ELEMENT_NODE
            ? (anchor as Element)
            : anchor.parentElement
        const isTouchSel =
          lastPointerTypeRef.current === 'touch' || lastPointerTypeRef.current === 'pen'
        if (readerMode === 'continuous' || isFocusSpread) {
          const pageEl = el?.closest<HTMLElement>('[data-pdf-page]')
          if (pageEl) handleSelectionMouseUp(Number(pageEl.dataset.pdfPage), pageEl, isTouchSel)
        } else if (pageContainerRef.current?.contains(anchor)) {
          handleSelectionMouseUp(pageRef.current, pageContainerRef.current, isTouchSel)
        }
      }, 180)
    }
    // Safety reset if a pointerup/cancel happens outside the page element.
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
  }, [readerMode, isFocusSpread, handleSelectionMouseUp])

  const pdfTouchStartRef = useRef<{ x: number; y: number } | null>(null)
  const pdfPinchRef = useRef<{ dist: number; startScale: number } | null>(null)
  const [pdfTurnAnim, setPdfTurnAnim] = useState<{ dir: 'next' | 'prev'; seq: number } | null>(null)

  function handleFocusTouchStart(e: React.TouchEvent) {
    if (!focusMode) return
    if (e.touches.length === 2) {
      const a = e.touches[0]
      const b = e.touches[1]
      if (a && b) {
        pdfPinchRef.current = {
          dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
          startScale: scale,
        }
        pdfTouchStartRef.current = null
      }
      return
    }
    if (e.touches.length === 1 && !pdfPinchRef.current) {
      const t = e.touches[0]
      if (t) pdfTouchStartRef.current = { x: t.clientX, y: t.clientY }
    }
  }

  function handleFocusTouchMove(e: React.TouchEvent) {
    if (!focusMode || e.touches.length !== 2 || !pdfPinchRef.current) return
    const a = e.touches[0]
    const b = e.touches[1]
    if (!a || !b) return
    const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    if (pdfPinchRef.current.dist <= 0) return
    const ratio = dist / pdfPinchRef.current.dist
    setFitMode('custom')
    setCustomScale(clampScale(Math.round(pdfPinchRef.current.startScale * ratio * 20) / 20))
  }

  function handleFocusTouchEnd(e: React.TouchEvent) {
    if (!focusMode) return
    if (pdfPinchRef.current) {
      if (e.touches.length < 2) pdfPinchRef.current = null
      return
    }
    const start = pdfTouchStartRef.current
    pdfTouchStartRef.current = null
    if (!start) return
    const t = e.changedTouches[0]
    if (!t) return
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) goNext()
      else goPrev()
    }
  }

  const triggerPdfTurn = useCallback((dir: 'next' | 'prev') => {
    setPdfTurnAnim((prev) => ({ dir, seq: (prev?.seq ?? 0) + 1 }))
  }, [])

  // Entering focus mode closes drawers/popovers and frames a single bound page (or 2-page spread in landscape).
  useEffect(() => {
    if (focusMode) {
      // Syncing an external mode change into local UI state (one-shot).
      /* eslint-disable react-hooks/set-state-in-effect */
      setDrawer(null)
      setSelection(null)
      setEditing(null)
      setReaderMode('single')
      setFitMode('fitPage')
      setPdfTurnAnim(null)
      /* eslint-enable react-hooks/set-state-in-effect */
      clearTouchSelection()
    }
  }, [focusMode])

  function noteDefine(word: string): boolean {
    const now = performance.now()
    if (lastDefineRef.current?.word === word && now - lastDefineRef.current.at < 900) return true
    lastDefineRef.current = { word, at: now }
    suppressSelectionRef.current = now + 900
    return false
  }

  function pageTextFor(selectedPage: number): string {
    return readerMode === 'continuous' || isFocusSpread
      ? (pageTextsRef.current.get(selectedPage) ?? '')
      : pageTextRef.current
  }

  const suppressTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => {
    return () => window.clearTimeout(suppressTimerRef.current)
  }, [])

  function openDefinition(rawText: string, contextPageText: string, anchor: AnchorRect) {
    const word = firstWordOf(rawText)
    const duplicate = noteDefine(word)
    // Always clear the native selection/editor first, even for a duplicate
    // define (e.g. a synthesized dblclick after double-tap-to-define).
    suppressClickRef.current = true
    window.clearTimeout(suppressTimerRef.current)
    suppressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false
    }, 900)
    window.getSelection()?.removeAllRanges()
    setSelection(null)
    setEditing(null)
    clearTouchSelection()
    if (duplicate) return
    const context = extractSentenceContext(contextPageText, rawText)
    onDefineWord(word, context, anchor)
  }

  /** Double-tap (touch): define the tapped word directly via caret APIs. */
  function defineWordAtPoint(selectedPage: number, clientX: number, clientY: number) {
    const container =
      readerMode === 'continuous' || isFocusSpread
        ? scrollRef.current?.querySelector<HTMLElement>(`[data-pdf-page="${selectedPage}"]`)
        : pageContainerRef.current
    if (!container) return
    const hit = getWordAtPoint(clientX, clientY, container)
    if (!hit) return
    openDefinition(hit.word, pageTextFor(selectedPage), hit.rect)
  }

  const longPressTimerRef = useRef<number | undefined>(undefined)
  const touchSelectRef = useRef<{
    page: number
    pointerId: number
    wordStart: CaretPoint
    wordEnd: CaretPoint
    container: HTMLElement
    cleanup: () => void
  } | null>(null)

  // Clear any pending long-press / active touch selection on unmount.
  useEffect(() => {
    return () => {
      window.clearTimeout(longPressTimerRef.current)
      touchSelectRef.current?.cleanup()
      touchSelectRef.current = null
    }
  }, [])

  /**
   * Long-press then drag selection (touch): native touch selection is
   * unreliable inside the transformed PDF text layer, so after a 450ms
   * hold we anchor a caret and extend the DOM selection ourselves as the
   * finger moves. On release the usual toolbar appears.
   */
  /** Ends a latched touch-selection session (listeners + scroll lock). */
  function clearTouchSelection() {
    touchSelectRef.current?.cleanup()
    touchSelectRef.current = null
    setTouchSelecting(false)
  }

  function startTouchSelection(
    selectedPage: number,
    clientX: number,
    clientY: number,
    pointerId: number,
  ) {
    const container =
      readerMode === 'continuous' || isFocusSpread
        ? scrollRef.current?.querySelector<HTMLElement>(`[data-pdf-page="${selectedPage}"]`)
        : pageContainerRef.current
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

    // Keep both word boundaries: forward drags anchor at the word start,
    // backward drags (before the word) anchor at its end so the touched
    // word stays included either way.
    const wordStart: CaretPoint = wordRange
      ? { node: wordRange.startContainer as Text, offset: wordRange.startOffset }
      : caret
    const wordEnd: CaretPoint = wordRange
      ? { node: wordRange.endContainer as Text, offset: wordRange.endOffset }
      : caret
    let lastRange: Range | null = wordRange ? wordRange.cloneRange() : null
    let downPointerId: number | null = pointerId
    // Synchronous per-move application: rAF callbacks are deferred during
    // an active touch scroll gesture, so throttling through them loses moves.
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
      // Latch: keep the session (and scroll lock) alive after finger-up so a
      // second drag can extend the same selection. Cleared on colour/Note/
      // Done/define via clearTouchSelection().
      const active = touchSelectRef.current
      const liveSel = window.getSelection()
      if ((!liveSel || liveSel.isCollapsed || !liveSel.toString().trim()) && lastRange) {
        liveSel?.removeAllRanges()
        liveSel?.addRange(lastRange.cloneRange())
      }
      if (active) handleSelectionMouseUp(active.page, active.container, true)
    }
    const onTouchMove = (touchEvent: TouchEvent) => {
      // Stop the scroll container from stealing the gesture mid-drag, and
      // drive extension from touch coordinates too (pointermove may be
      // cancelled by the browser mid-drag).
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
    touchSelectRef.current = { page: selectedPage, pointerId, wordStart, wordEnd, container, cleanup }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('touchmove', onTouchMove, { passive: false })
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('contextmenu', onContextMenu, true)
  }

  function handlePagePointerDown(event: ReactPointerEvent, selectedPage: number) {
    // Ignore additional fingers while a gesture is already being tracked.
    if (activePointerIdRef.current !== null) return
    activePointerIdRef.current = event.pointerId
    lastPointerTypeRef.current = event.pointerType
    pointerDownRef.current = true
    tapDownRef.current = { x: event.clientX, y: event.clientY, t: performance.now() }
    // Already latched: this touch extends the existing selection instead
    // of starting a new long-press.
    if (touchSelectRef.current) return
    if (event.pointerType === 'touch' || event.pointerType === 'pen') {
      const { clientX, clientY, pointerId } = event
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = window.setTimeout(() => {
        if (activePointerIdRef.current === pointerId) {
          startTouchSelection(selectedPage, clientX, clientY, pointerId)
        }
      }, 450)
    }
  }

  function handlePagePointerMove(event: ReactPointerEvent) {
    if (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) return
    if (touchSelectRef.current) return
    const down = tapDownRef.current
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 28) {
      window.clearTimeout(longPressTimerRef.current)
    }
  }

  function handlePagePointerCancel(event: ReactPointerEvent) {
    if (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) return
    activePointerIdRef.current = null
    pointerDownRef.current = false
    tapDownRef.current = null
    lastTapRef.current = null
    window.clearTimeout(longPressTimerRef.current)
  }

  function handlePagePointerUp(event: ReactPointerEvent, selectedPage: number) {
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
    lastTapRef.current = { x: event.clientX, y: event.clientY, t: now, page: selectedPage }
    if (
      last &&
      last.page === selectedPage &&
      now - last.t < 500 &&
      Math.hypot(event.clientX - last.x, event.clientY - last.y) < 30
    ) {
      // Double-tap on an existing highlight defines its word too (the
      // highlight overlay sits above the text layer, so caret hit-testing
      // alone would miss it).
      const rectEl = (event.target as Element).closest?.('[data-highlight-id]')
      const highlightId = rectEl ? (rectEl as HTMLElement).dataset.highlightId : undefined
      const highlight = highlightId ? highlights.find((h) => h.id === highlightId) : undefined
      if (highlight && rectEl) {
        const rr = rectEl.getBoundingClientRect()
        openDefinition(highlight.text, pageTextFor(highlight.page), {
          left: rr.left,
          top: rr.top,
          right: rr.right,
          bottom: rr.bottom,
        })
      } else if (
        !(event.target as Element).closest?.('button, input, select, textarea, img')
      ) {
        defineWordAtPoint(selectedPage, event.clientX, event.clientY)
      }
    }
  }

  function handleHighlight(color: HighlightColor) {
    if (!selection) return
    onAddHighlight({
      bookId,
      page: selection.page,
      text: selection.text,
      color,
      rects: selection.rects,
    })
    window.getSelection()?.removeAllRanges()
    setSelection(null)
    clearTouchSelection()
  }

  function handleNoteFromSelection() {
    if (!selection) return
    onAddNoteFromSelection(selection.text, selection.page)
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
    if (!selection) return
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return
    const container =
      readerMode === 'continuous' || isFocusSpread
        ? scrollRef.current?.querySelector<HTMLElement>(`[data-pdf-page="${selection.page}"]`)
        : pageContainerRef.current
    if (!container) return
    const currentRange = sel.getRangeAt(0)
    const index = buildNormalizedTextIndex(container)
    const start = normalizedOffsetFor(index, currentRange.startContainer, currentRange.startOffset, 'start')
    const end = normalizedOffsetFor(index, currentRange.endContainer, currentRange.endOffset, 'end')
    const bounds = sentenceBounds(index.text, start, end)
    const expanded = rangeFromNormalizedOffsets(index, bounds.start, bounds.end)
    if (!expanded) return
    sel.removeAllRanges()
    sel.addRange(expanded)
    handleSelectionMouseUp(selection.page, container, selection.touch)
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

  /**
   * Double-click: look up the word immediately and clear the native
   * selection (its translucent wash is what makes the word look blurred).
   */
  function handleDoubleClick(selectedPage: number, target: Element) {
    if (target.closest('.highlight-rect')) return
    const sel = window.getSelection()
    const text = sel?.toString().trim() ?? ''
    if (!sel || !text || sel.isCollapsed) return

    const rangeRect = sel.getRangeAt(0).getBoundingClientRect()
    openDefinition(text, pageTextFor(selectedPage), {
      left: rangeRect.left,
      top: rangeRect.top,
      right: rangeRect.right,
      bottom: rangeRect.bottom,
    })
  }

  function handleHighlightClick(event: MouseEvent, highlight: Highlight) {
    event.stopPropagation()
    // A just-completed double-tap define suppresses the follow-on click.
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    setSelection(null)
    setEditing({
      highlight,
      position: {
        x: Math.max(110, Math.min(event.clientX, window.innerWidth - 110)),
        y: Math.max(70, event.clientY - 10),
      },
    })
  }

  /* ------------------------------ Navigation ------------------------------ */
  const scrollToPageElement = useCallback((targetPage: number) => {
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-pdf-page="${targetPage}"]`)
      ?.scrollIntoView({ block: 'start' })
  }, [])

  /** TOC/thumbnail jumps: change page and (in continuous mode) scroll to it. */
  function handleJumpToPage(targetPage: number) {
    onPageChange(targetPage)
    if (readerMode === 'continuous') {
      lastSyncedPageRef.current = targetPage
      requestAnimationFrame(() => scrollToPageElement(targetPage))
    }
  }

  function handleModeChange(nextMode: ReaderMode) {
    setReaderMode(nextMode)
    if (nextMode === 'continuous') {
      setFitMode((prev) => (prev === 'fitPage' ? 'fitWidth' : prev))
      lastSyncedPageRef.current = page
      requestAnimationFrame(() => scrollToPageElement(page))
    }
  }

  function handleContinuousScroll() {
    if (continuousScrollRafRef.current !== undefined) return
    continuousScrollRafRef.current = requestAnimationFrame(() => {
      continuousScrollRafRef.current = undefined
      const container = scrollRef.current
      if (!container) return
      const pages = container.querySelectorAll<HTMLElement>('[data-pdf-page]')
      if (pages.length === 0) return
      const threshold = container.getBoundingClientRect().top + 140
      let lo = 0
      let hi = pages.length - 1
      let currentIdx = 0
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (pages[mid].getBoundingClientRect().top <= threshold) {
          currentIdx = mid
          lo = mid + 1
        } else {
          hi = mid - 1
        }
      }
      const current = Number(pages[currentIdx]?.dataset.pdfPage ?? 1)
      if (current !== lastSyncedPageRef.current) {
        // Mark as synced first so the page-prop effect below doesn't fight
        // the user's own scrolling by re-scrolling to the same page.
        lastSyncedPageRef.current = current
        onPageChange(current)
      }
    })
  }

  useEffect(() => {
    return () => {
      if (continuousScrollRafRef.current !== undefined) {
        cancelAnimationFrame(continuousScrollRafRef.current)
      }
    }
  }, [])

  // External page changes (panel jumps, page-jump box, prev/next, initial
  // load) scroll the continuous view to that page. Scroll-driven changes
  // update lastSyncedPageRef first (see handleContinuousScroll).
  useEffect(() => {
    if (readerMode !== 'continuous' || !pdfDoc) return
    if (page === lastSyncedPageRef.current) return
    lastSyncedPageRef.current = page
    const frame = requestAnimationFrame(() => scrollToPageElement(page))
    return () => cancelAnimationFrame(frame)
  }, [readerMode, pdfDoc, page, scrollToPageElement])

  function submitPageJump(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = event.currentTarget.elements.namedItem('page') as HTMLInputElement | null
    const target = parseInt(input?.value ?? '', 10)
    if (!Number.isNaN(target) && totalPages > 0) {
      onPageChange(Math.max(1, Math.min(target, totalPages)))
    }
  }

  const goPrev = useCallback(() => {
    if (isFocusSpread) {
      if (spreadLeftPage > 1) {
        triggerPdfTurn('prev')
        onPageChange(Math.max(1, spreadLeftPage - 2))
      }
      return
    }
    if (page > 1) {
      if (focusMode) triggerPdfTurn('prev')
      onPageChange(page - 1)
    }
  }, [isFocusSpread, spreadLeftPage, focusMode, page, onPageChange, triggerPdfTurn])

  const goNext = useCallback(() => {
    if (isFocusSpread) {
      if (totalPages > 0 && spreadLeftPage + 2 <= totalPages) {
        triggerPdfTurn('next')
        onPageChange(spreadLeftPage + 2)
      }
      return
    }
    if (totalPages > 0 && page < totalPages) {
      if (focusMode) triggerPdfTurn('next')
      onPageChange(page + 1)
    }
  }, [isFocusSpread, spreadLeftPage, focusMode, page, totalPages, onPageChange, triggerPdfTurn])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      if (target && target.closest('input, textarea, select, [contenteditable]')) return

      if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) {
        e.preventDefault()
        zoomBy(0.2)
      } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault()
        zoomBy(-0.2)
      } else if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault()
        setFitMode('custom')
        setCustomScale(initialZoom)
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        goPrev()
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        goNext()
      } else if (e.key === 'Escape') {
        setEditing(null)
        setSelection(null)
        clearTouchSelection()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [goPrev, goNext, zoomBy, initialZoom])

  const pageHighlights = highlightsByPage.get(page) ?? EMPTY_HIGHLIGHTS
  const progress = totalPages > 0 ? Math.round((page / totalPages) * 100) : 0
  // In single-page mode the editor only shows on its page; in continuous
  // mode any visible page's highlight can be edited where it was clicked.
  const activeEditing =
    editing &&
    (readerMode === 'continuous' ||
      (isFocusSpread
        ? editing.highlight.page === spreadLeftPage || editing.highlight.page === spreadRightPage
        : editing.highlight.page === page))
      ? editing
      : null

  if (loading) {
    return (
      <div className="pdf-viewer pdf-viewer--loading" role="status">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading PDF…</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="pdf-viewer pdf-viewer--error" role="alert">
        <div className="error-icon" aria-hidden="true">⚠</div>
        <p>Error loading PDF</p>
        <p className="error-message">{error}</p>
      </div>
    )
  }

  return (
    <div className="pdf-viewer">
      <div className="pdf-toolbar">
        <div className="page-controls">
          <button
            type="button"
            className={`btn btn-sm ${drawer === 'toc' ? 'btn-active' : ''}`}
            onClick={() => setDrawer(drawer === 'toc' ? null : 'toc')}
            title="Table of contents"
            aria-pressed={drawer === 'toc'}
            aria-label="Toggle table of contents"
          >
            <span aria-hidden="true">☰</span> Contents
          </button>
          <button
            type="button"
            className={`btn btn-sm ${drawer === 'thumbs' ? 'btn-active' : ''}`}
            onClick={() => setDrawer(drawer === 'thumbs' ? null : 'thumbs')}
            title="Page thumbnails"
            aria-pressed={drawer === 'thumbs'}
            aria-label="Toggle page thumbnails"
          >
            <span aria-hidden="true">▦</span> Pages
          </button>
          <button
            type="button"
            className={`btn btn-sm ${readerMode === 'single' ? 'btn-active' : ''}`}
            onClick={() => handleModeChange('single')}
            title="Single-page view"
            aria-pressed={readerMode === 'single'}
          >
            Single
          </button>
          <button
            type="button"
            className={`btn btn-sm ${readerMode === 'continuous' ? 'btn-active' : ''}`}
            onClick={() => handleModeChange('continuous')}
            title="Continuous scroll view"
            aria-pressed={readerMode === 'continuous'}
          >
            Continuous
          </button>
          <button type="button" className="btn btn-sm" disabled={page <= 1} onClick={goPrev} aria-label="Previous page">
            <span aria-hidden="true">←</span> Prev
          </button>
          <form className="page-jump" onSubmit={submitPageJump}>
            <input
              key={page}
              name="page"
              className="page-jump-input"
              defaultValue={page}
              aria-label="Go to page"
              inputMode="numeric"
            />
            <span className="page-jump-total">/ {totalPages}</span>
          </form>
          <button type="button" className="btn btn-sm" disabled={page >= totalPages} onClick={goNext} aria-label="Next page">
            Next <span aria-hidden="true">→</span>
          </button>
          <span className="page-progress">{progress}%</span>
        </div>

        <div className="zoom-controls">
          <button
            type="button"
            className={`btn btn-sm ${fitMode === 'fitPage' ? 'btn-active' : ''}`}
            aria-pressed={fitMode === 'fitPage'}
            disabled={readerMode === 'continuous'}
            title={readerMode === 'continuous' ? 'Fit Page is unavailable in continuous view — use Fit Width' : undefined}
            onClick={() => setFitMode('fitPage')}
          >
            Fit Page
          </button>
          <button
            type="button"
            className={`btn btn-sm ${fitMode === 'fitWidth' ? 'btn-active' : ''}`}
            aria-pressed={fitMode === 'fitWidth'}
            onClick={() => setFitMode('fitWidth')}
          >
            Fit Width
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={scale <= MIN_SCALE}
            onClick={() => zoomBy(-0.2)}
            aria-label="Zoom out"
          >
            −
          </button>
          <span>{Math.round(scale * 100)}%</span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={scale >= MAX_SCALE}
            onClick={() => zoomBy(0.2)}
            aria-label="Zoom in"
          >
            +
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
        {drawer === 'toc' && (
          <aside className="viewer-drawer">
            <div className="drawer-header">
              <h3>Contents</h3>
              <button type="button" className="drawer-close" onClick={() => setDrawer(null)} aria-label="Close contents">
                <CloseIcon />
              </button>
            </div>
            {toc.length === 0 ? (
              <p className="drawer-empty">This PDF has no embedded outline.</p>
            ) : (
              <ul className="toc-list">
                {toc.map((item, i) => (
                  <li key={`${item.page}-${i}`} style={{ paddingLeft: `${item.depth * 14}px` }}>
                    <button
                      type="button"
                      className={`toc-item ${item.page === page ? 'active' : ''}`}
                      onClick={() => handleJumpToPage(item.page)}
                    >
                      <span className="toc-title">{item.title}</span>
                      <span className="toc-page">{item.page}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}

        {drawer === 'thumbs' && pdfDoc && (
          <aside className="viewer-drawer viewer-drawer-thumbs">
            <div className="drawer-header">
              <h3>Pages</h3>
              <button type="button" className="drawer-close" onClick={() => setDrawer(null)} aria-label="Close pages">
                <CloseIcon />
              </button>
            </div>
            <div className="thumbs-list">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNumber) => (
                <PageThumb
                  key={pageNumber}
                  doc={pdfDoc}
                  pageNumber={pageNumber}
                  active={pageNumber === page}
                  onClick={handleJumpToPage}
                />
              ))}
            </div>
          </aside>
        )}

        {readerMode === 'continuous' && pdfDoc ? (
          <div
            className="pdf-scroll continuous-scroll"
            ref={scrollRef}
            onScroll={handleContinuousScroll}
          >
            <div className="continuous-pages">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNumber) => (
                <ContinuousPageView
                  key={pageNumber}
                  doc={pdfDoc}
                  pageNumber={pageNumber}
                  scale={scale}
                  assumedPtSize={assumedPtSize}
                  pageHighlightsList={highlightsByPage.get(pageNumber) ?? EMPTY_HIGHLIGHTS}
                  defaultColor={defaultColor}
                  scrollRootRef={scrollRef}
                  onTextExtracted={onTextExtracted}
                  onPageMouseUp={handleSelectionMouseUp}
                  onPageDoubleClick={handleDoubleClick}
                  onPagePointerDown={handlePagePointerDown}
                  onPagePointerUp={handlePagePointerUp}
                  onPagePointerMove={handlePagePointerMove}
                  onPagePointerCancel={handlePagePointerCancel}
                  selecting={touchSelecting}
                  onHighlightClick={handleHighlightClick}
                />
              ))}
            </div>
          </div>
        ) : isFocusSpread && pdfDoc ? (
          <div className="pdf-scroll" ref={scrollRef}>
            <div
              className="focus-pdf-spread"
              onTouchStart={handleFocusTouchStart}
              onTouchMove={handleFocusTouchMove}
              onTouchEnd={handleFocusTouchEnd}
              onClick={(e) => {
                const sel = window.getSelection()
                if (sel && !sel.isCollapsed && sel.toString().trim()) return
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                const relX = (e.clientX - rect.left) / rect.width
                if (relX < 0.2) goPrev()
                else if (relX > 0.8) goNext()
              }}
            >
              <div className="book-focus-spine" aria-hidden="true" />
              {pdfTurnAnim && (
                <div
                  key={pdfTurnAnim.seq}
                  className={`book-turn-leaf spread-${pdfTurnAnim.dir}`}
                  onAnimationEnd={() => setPdfTurnAnim(null)}
                  aria-hidden="true"
                />
              )}
              <ContinuousPageView
                key={`spread-left-${spreadLeftPage}`}
                doc={pdfDoc}
                pageNumber={spreadLeftPage}
                scale={scale}
                assumedPtSize={fitBaseSize}
                pageHighlightsList={highlightsByPage.get(spreadLeftPage) ?? EMPTY_HIGHLIGHTS}
                defaultColor={defaultColor}
                scrollRootRef={scrollRef}
                onTextExtracted={onTextExtracted}
                onPageMouseUp={handleSelectionMouseUp}
                onPageDoubleClick={handleDoubleClick}
                onPagePointerDown={handlePagePointerDown}
                onPagePointerUp={handlePagePointerUp}
                onPagePointerMove={handlePagePointerMove}
                onPagePointerCancel={handlePagePointerCancel}
                selecting={touchSelecting}
                onHighlightClick={handleHighlightClick}
                forceRender
                extraClassName="spread-page-left"
              />
              {spreadRightPage !== null ? (
                <ContinuousPageView
                  key={`spread-right-${spreadRightPage}`}
                  doc={pdfDoc}
                  pageNumber={spreadRightPage}
                  scale={scale}
                  assumedPtSize={fitBaseSize}
                  pageHighlightsList={highlightsByPage.get(spreadRightPage) ?? EMPTY_HIGHLIGHTS}
                  defaultColor={defaultColor}
                  scrollRootRef={scrollRef}
                  onTextExtracted={onTextExtracted}
                  onPageMouseUp={handleSelectionMouseUp}
                  onPageDoubleClick={handleDoubleClick}
                  onPagePointerDown={handlePagePointerDown}
                  onPagePointerUp={handlePagePointerUp}
                  onPagePointerMove={handlePagePointerMove}
                  onPagePointerCancel={handlePagePointerCancel}
                  selecting={touchSelecting}
                  onHighlightClick={handleHighlightClick}
                  forceRender
                  extraClassName="spread-page-right"
                />
              ) : (
                <div
                  className="focus-pdf-blank-leaf"
                  style={{
                    width: fitBaseSize.width > 0 ? fitBaseSize.width * scale : undefined,
                    height: fitBaseSize.height > 0 ? fitBaseSize.height * scale : undefined,
                  }}
                  aria-hidden="true"
                />
              )}
            </div>
            {totalPages > 0 && (
              <div className="focus-pdf-page-pill" aria-live="polite">
                {spreadRightPage !== null
                  ? `Pages ${spreadLeftPage}–${spreadRightPage} of ${totalPages}`
                  : `Page ${spreadLeftPage} of ${totalPages}`}
              </div>
            )}
            <div className="focus-zoom-bar" role="group" aria-label="Zoom controls">
              <button
                type="button"
                disabled={scale <= MIN_SCALE}
                onClick={() => zoomBy(-0.2)}
                aria-label="Zoom out"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => setFitMode('fitPage')}
                aria-label="Fit page"
                title="Fit page"
              >
                <span>{fitMode === 'fitPage' ? 'Fit' : `${Math.round(scale * 100)}%`}</span>
              </button>
              <button
                type="button"
                disabled={scale >= MAX_SCALE}
                onClick={() => zoomBy(0.2)}
                aria-label="Zoom in"
              >
                +
              </button>
            </div>
          </div>
        ) : (
          <div className="pdf-scroll" ref={scrollRef}>
            <div
              ref={pageContainerRef}
              className="page-container"
              style={{
                width: pageSize.width,
                height: pageSize.height,
                touchAction: touchSelecting ? 'none' : undefined,
              }}
              onTouchStart={handleFocusTouchStart}
              onTouchMove={handleFocusTouchMove}
              onTouchEnd={handleFocusTouchEnd}
              onClick={(e) => {
                if (!focusMode) return
                const sel = window.getSelection()
                if (sel && !sel.isCollapsed && sel.toString().trim()) return
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                const relX = (e.clientX - rect.left) / rect.width
                if (relX < 0.22) goPrev()
                else if (relX > 0.78) goNext()
              }}
              onMouseUp={handleMouseUp}
              onDoubleClick={(e) => handleDoubleClick(page, e.target as Element)}
              onPointerDown={(e) => handlePagePointerDown(e, page)}
              onPointerUp={(e) => handlePagePointerUp(e, page)}
              onPointerMove={handlePagePointerMove}
              onPointerCancel={handlePagePointerCancel}
            >
              <canvas ref={canvasRef} className="pdf-canvas" />
              {focusMode && pdfTurnAnim && (
                <div
                  key={pdfTurnAnim.seq}
                  className={`book-turn-leaf single-${pdfTurnAnim.dir}`}
                  onAnimationEnd={() => setPdfTurnAnim(null)}
                  aria-hidden="true"
                />
              )}
              <div ref={textLayerRef} className="text-layer custom-text-layer" />
              <div className="highlight-layer">
                {pageHighlights.flatMap((highlight) =>
                  highlight.rects.map((rect, i) => (
                    <div
                      key={`${highlight.id}-${i}`}
                      className="highlight-rect"
                    data-highlight-id={highlight.id}
                      title={`${highlight.text} — click to edit`}
                      style={{
                        left: `${rect.x * 100}%`,
                        top: `${rect.y * 100}%`,
                        width: `${rect.width * 100}%`,
                        height: `${rect.height * 100}%`,
                        backgroundColor: HIGHLIGHT_COLORS_RGBA[highlight.color || defaultColor],
                      }}
                      onMouseUp={(e) => e.stopPropagation()}
                      onClick={(e) => handleHighlightClick(e, highlight)}
                    />
                  )),
                )}
              </div>
            </div>
            {focusMode && totalPages > 0 && (
              <>
                <div className="focus-pdf-page-pill" aria-live="polite">
                  Page {page} of {totalPages}
                </div>
                <div className="focus-zoom-bar" role="group" aria-label="Zoom controls">
                  <button
                    type="button"
                    disabled={scale <= MIN_SCALE}
                    onClick={() => zoomBy(-0.2)}
                    aria-label="Zoom out"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    onClick={() => setFitMode('fitPage')}
                    aria-label="Fit page"
                    title="Fit page"
                  >
                    <span>{fitMode === 'fitPage' ? 'Fit' : `${Math.round(scale * 100)}%`}</span>
                  </button>
                  <button
                    type="button"
                    disabled={scale >= MAX_SCALE}
                    onClick={() => zoomBy(0.2)}
                    aria-label="Zoom in"
                  >
                    +
                  </button>
                </div>
              </>
            )}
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
