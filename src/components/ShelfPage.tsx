import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import type { Book, BookStatus } from '../types'
import { BrandMark, EmptyCodexGraphic } from './BrandMark'
import { CloseIcon } from './icons'

/**
 * My Shelf — modelled exactly on the layoffsandhires.com/engineering shelf:
 * floating pill header, title row, sliding-indicator group pills, and a
 * full-viewport 3D carousel where books stand spine-out and the centered
 * book rotates to face its cover. Drag / wheel / arrow keys move through
 * the shelf; clicking the centered book (or Enter) opens its detail sheet.
 */

interface ShelfPageProps {
  books: Book[]
  activeBookId: string | null
  highlightCounts: Record<string, number>
  noteCounts: Record<string, number>
  onOpenBook: (bookId: string) => void
  onImportBook: (file: File) => void
  onSetStatus: (bookId: string, status: BookStatus) => void
  onFetchCover: (book: Book) => void
  onUpgradeCovers: () => void
  onExportLibrary: () => void
  onImportBackup: (file: File) => void
  onOpenDiscover: () => void
  onDeleteBook: (bookId: string) => void
  onBackToReader: () => void
  onGoLanding: () => void
  headerRight?: ReactNode
}

type GroupKey = 'all' | BookStatus

const GROUPS: { key: GroupKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'reading', label: 'Currently Reading' },
  { key: 'want', label: 'Want to Read' },
  { key: 'finished', label: 'Finished' },
]

const STATUS_LABELS: Record<BookStatus, string> = {
  reading: 'Currently Reading',
  want: 'Want to Read',
  finished: 'Finished',
}

// Per-book archival bookbinding palettes (bg / fg / band), assigned in shelf order.
const PALETTES: { bg: string; fg: string; band: string }[] = [
  { bg: '#1D2430', fg: '#F1F3F6', band: '#C43E22' },
  { bg: '#6E2228', fg: '#F7F4EE', band: '#E5DEC9' },
  { bg: '#263B32', fg: '#F3F5F2', band: '#C8A352' },
  { bg: '#E7E4DC', fg: '#171B22', band: '#B83B24' },
  { bg: '#263954', fg: '#F1F3F6', band: '#D9C89A' },
  { bg: '#32363D', fg: '#F1F3F6', band: '#89A4C7' },
  { bg: '#DCD6C8', fg: '#171B22', band: '#284B70' },
  { bg: '#4E5434', fg: '#F6F4EC', band: '#E3D5A8' },
  { bg: '#69442E', fg: '#F7F3EC', band: '#D9B166' },
  { bg: '#1B2D47', fg: '#F1F3F6', band: '#D24C2F' },
  { bg: '#ECEAE4', fg: '#171B22', band: '#3D5E4C' },
  { bg: '#232226', fg: '#EDEBE6', band: '#BFC6CF' },
]

function mod(n: number, m: number): number {
  return ((n % m) + m) % m
}
/** Signed shortest offset of tape `index` from position `s` over `total` tapes. */
function wrappedOffset(index: number, s: number, total: number): number {
  const r = mod(index - s, total)
  return r > total / 2 ? r - total : r
}
/** Nearest copy of book `target` to the current position `e`. */
function nearestCopy(e: number, target: number, total: number): number {
  const r = Math.round(e)
  return r + mod(target - mod(r, total) + total / 2, total) - total / 2
}

function statusOf(book: Book): BookStatus {
  if (book.status) return book.status
  if (book.pageCount > 0 && book.lastPage >= book.pageCount) return 'finished'
  if (book.lastPage > 1) return 'reading'
  return 'want'
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

interface TapeEntry {
  el: HTMLDivElement
  sp: HTMLElement
  cv: HTMLElement
  lift: number
  vis: boolean
}

interface EngineState {
  s: number
  T: number
  H: number
  ws: number
  gap: number
  dMax: number
  dS: number
  widths: number[]
  mx: number
  my: number
  cx: number
  cy: number
  tiltX: number
  tiltY: number
  hover: number
  over: boolean
  onCover: boolean
  centerId: string | null
  rm: boolean
}

export function ShelfPage({
  books,
  activeBookId,
  highlightCounts,
  noteCounts,
  onOpenBook,
  onImportBook,
  onSetStatus,
  onFetchCover,
  onUpgradeCovers,
  onExportLibrary,
  onImportBackup,
  onOpenDiscover,
  onDeleteBook,
  onBackToReader,
  onGoLanding,
  headerRight,
}: ShelfPageProps) {
  const fitRef = useRef<HTMLDivElement>(null)
  const shelfRef = useRef<HTMLDivElement>(null)
  const probeRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const cursorRef = useRef<HTMLDivElement>(null)
  const pillsRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const liveRef = useRef<HTMLParagraphElement>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const posterBookRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const openBookBtnRef = useRef<HTMLButtonElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const backupInputRef = useRef<HTMLInputElement>(null)
  const tapesRef = useRef<(TapeEntry | null)[]>([])

  const [detailIndex, setDetailIndex] = useState<number | null>(null)
  const detailOpenRef = useRef(false)
  const [ready, setReady] = useState(false)

  const booksRef = useRef(books)
  const activeBookIdRef = useRef(activeBookId)
  useEffect(() => {
    booksRef.current = books
  }, [books])
  useEffect(() => {
    activeBookIdRef.current = activeBookId
  }, [activeBookId])

  const engineRef = useRef<EngineState>({
    s: 0,
    T: 0,
    H: 0,
    ws: 0,
    gap: 0,
    dMax: 0,
    dS: 0,
    widths: [],
    mx: -1,
    my: -1,
    cx: -1,
    cy: -1,
    tiltX: 0,
    tiltY: 0,
    hover: -1,
    over: false,
    onCover: false,
    centerId: null,
    rm: false,
  })

  const p = books.length
  const totalTapes = 3 * p
  const booksKey = books.map((b) => b.id).join('|')

  const wakeRef = useRef<() => void>(() => {})

  const tapeRefCallbacks = useMemo(
    () =>
      Array.from({ length: totalTapes }, (_, index) => (el: HTMLDivElement | null) => {
        if (!el) {
          tapesRef.current[index] = null
          return
        }
        tapesRef.current[index] = {
          el,
          sp: el.children[0] as HTMLElement,
          cv: el.children[1] as HTMLElement,
          lift: 0,
          vis: true,
        }
      }),
    [totalTapes],
  )

  const openDetail = useCallback(
    (modIndex: number) => {
      detailOpenRef.current = true
      setDetailIndex(modIndex)
    },
    [setDetailIndex],
  )

  const closeDetail = useCallback(() => {
    detailOpenRef.current = false
    setDetailIndex(null)
    openBookBtnRef.current?.focus({ preventScroll: true })
  }, [setDetailIndex])

  /* Focus the Close button when the sheet opens; inert the rest while open. */
  useEffect(() => {
    if (detailIndex === null) return
    closeBtnRef.current?.focus({ preventScroll: true })
    const page = detailRef.current?.parentElement
    if (!page) return
    const siblings = Array.from(page.children).filter((el) => el !== detailRef.current)
    for (const el of siblings) el.setAttribute('inert', '')
    return () => {
      for (const el of siblings) el.removeAttribute('inert')
    }
  }, [detailIndex])

  /* ------------------------------ Carousel engine ------------------------------ */
  useEffect(() => {
    const fitEl = fitRef.current
    const shelfEl = shelfRef.current
    const stageEl = stageRef.current
    const cursorEl = cursorRef.current
    const probeEl = probeRef.current
    const sectionEl = sectionRef.current
    if (!fitEl || !shelfEl || !stageEl || !cursorEl || !probeEl || !sectionEl) return

    const list = booksRef.current
    const count = list.length
    if (count === 0) return
    const total = 3 * count
    const st = engineRef.current
    st.rm = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    // Preserve the centered book across book-list changes (import/delete).
    const preservedId =
      st.centerId ?? activeBookIdRef.current ?? list[0]?.id ?? null
    const preservedIndex = Math.max(
      0,
      list.findIndex((b) => b.id === preservedId),
    )
    st.s = count + preservedIndex
    st.T = count + preservedIndex
    st.hover = -1
    st.over = false
    st.onCover = false
    st.tiltX = 0
    st.tiltY = 0

    const pillButtons = Array.from(
      pillsRef.current?.querySelectorAll<HTMLButtonElement>('button[data-g]') ?? [],
    )
    const indicatorEl = indicatorRef.current

    const measure = () => {
      st.H = probeEl.getBoundingClientRect().height
      if (!st.H) return
      st.ws = 0.15 * st.H
      st.gap = 0.03 * st.H
      st.widths = list.map(() => st.H * 0.75)
      st.dMax = Math.max(...st.widths)
      shelfEl.style.setProperty('--hpx', `${st.H}px`)
      shelfEl.style.setProperty('--ws', `${st.ws}px`)
      tapesRef.current.forEach((tape, n) => {
        if (tape) tape.el.style.setProperty('--dd', `${st.widths[n % count]}px`)
      })
    }

    const updateIndicator = () => {
      if (!indicatorEl || pillButtons.length === 0) return
      const active = mod(Math.round(st.s), count)
      const group = String(statusOf(list[active] as Book))
      pillButtons.forEach((btn) => {
        if (btn.dataset.g === group) {
          btn.toggleAttribute('data-on', true)
          indicatorEl.style.width = `${btn.offsetWidth}px`
          indicatorEl.style.transform = `translateX(${btn.offsetLeft}px)`
          const scroller = btn.parentElement
          if (
            scroller &&
            (btn.offsetLeft < scroller.scrollLeft ||
              btn.offsetLeft + btn.offsetWidth > scroller.scrollLeft + scroller.clientWidth)
          ) {
            scroller.scrollTo({
              left: btn.offsetLeft - 4,
              behavior: st.rm ? 'auto' : 'smooth',
            })
          }
        } else {
          btn.toggleAttribute('data-on', false)
        }
      })
    }

    const openCentered = () => {
      if (detailOpenRef.current) return
      detailOpenRef.current = true
      st.T = Math.round(st.T)
      st.s = st.T
      const active = mod(Math.round(st.s), count)
      setDetailIndex(active)
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (detailOpenRef.current) {
        if (e.key === 'Escape') closeDetail()
        return
      }
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable]')) return
      if (e.key === 'ArrowLeft') {
        st.T = Math.round(st.T) - 1
        wake()
        e.preventDefault()
      } else if (e.key === 'ArrowRight') {
        st.T = Math.round(st.T) + 1
        wake()
        e.preventDefault()
      } else if (e.key === 'Enter' && (document.activeElement === document.body)) {
        openCentered()
      }
    }

    let wheelTimer = 0
    const onWheel = (e: WheelEvent) => {
      if (detailOpenRef.current || e.ctrlKey) return
      e.preventDefault()
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      st.T += (delta / (st.ws + st.gap)) * 0.5
      wake()
      window.clearTimeout(wheelTimer)
      wheelTimer = window.setTimeout(() => {
        st.T = Math.round(st.T)
        wake()
      }, 160)
    }

    let down = false
    let dragging = false
    let dragDistance = 0
    let startX = 0
    let startT = 0
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || detailOpenRef.current) return
      down = true
      dragging = false
      dragDistance = 0
      startX = e.clientX
      startT = st.T
      wake()
    }
    const onPointerMove = (e: PointerEvent) => {
      st.mx = e.clientX
      st.my = e.clientY
      if (st.cx < 0) {
        st.cx = st.mx
        st.cy = st.my
      }
      if (down) {
        const dx = e.clientX - startX
        if (!dragging && Math.abs(dx) > 5) {
          dragging = true
        }
        if (dragging) {
          dragDistance = Math.max(dragDistance, Math.abs(dx))
          st.T = startT - dx / (st.ws + st.gap)
        }
      }
      wake()
    }
    const endDrag = () => {
      if (dragging) {
        st.T = Math.round(st.T)
        wake()
      }
      dragging = false
      down = false
    }
    const onPointerCancel = () => {
      endDrag()
      dragDistance = 0
    }
    const onClick = (e: MouseEvent) => {
      const tapeEl = (e.target as Element).closest?.('[data-v]')
      // Only a real drag (>12px) suppresses the click; small pointer
      // movement while pressing still counts as a click.
      if (!tapeEl || dragDistance > 12 || detailOpenRef.current) return
      const v = Number((tapeEl as HTMLElement).dataset.v)
      const rFromS = wrappedOffset(v, st.s, total)
      const rFromT = wrappedOffset(v, st.T, total)
      if (Math.abs(rFromS) <= 0.5 || Math.abs(rFromT) <= 0.5) openCentered()
      else {
        st.T = Math.round(st.T + rFromS)
        wake()
      }
    }
    const onPointerOver = (e: PointerEvent) => {
      const tapeEl = (e.target as Element).closest?.('[data-v]')
      st.hover = tapeEl ? Number((tapeEl as HTMLElement).dataset.v) : -1
      wake()
    }
    const onPointerEnter = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        st.over = true
        wake()
      }
    }
    const onPointerLeave = () => {
      st.over = false
      st.hover = -1
      wake()
    }
    const onResize = () => {
      measure()
      updateIndicator()
      wake()
    }

    const pillHandlers: (() => void)[] = []
    pillButtons.forEach((btn) => {
      const handler = () => {
        const group = btn.dataset.g
        if (group === 'all') {
          st.T = nearestCopy(st.T, 0, count)
          wake()
          return
        }
        const idx = booksRef.current.findIndex((b) => statusOf(b) === group)
        if (idx >= 0) {
          st.T = nearestCopy(st.T, idx, count)
          wake()
        }
      }
      btn.addEventListener('click', handler)
      pillHandlers.push(() => btn.removeEventListener('click', handler))
    })

    sectionEl.addEventListener('wheel', onWheel, { passive: false })
    sectionEl.addEventListener('pointerdown', onPointerDown)
    sectionEl.addEventListener('click', onClick)
    sectionEl.addEventListener('pointerover', onPointerOver)
    sectionEl.addEventListener('pointerenter', onPointerEnter)
    sectionEl.addEventListener('pointerleave', onPointerLeave)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', endDrag)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('resize', onResize)
    const resizeObserver = new ResizeObserver(onResize)
    resizeObserver.observe(fitEl)
    document.fonts?.ready.then(() => updateIndicator()).catch(() => undefined)
    measure()

    let raf = 0
    let lastTs = performance.now()
    let cursorClass = ''
    let firstFrame = true

    const wake = () => {
      if (raf) return
      lastTs = performance.now()
      raf = requestAnimationFrame(loop)
    }
    wakeRef.current = wake

    const loop = (ts: number) => {
      raf = 0
      const dt = Math.min(0.05, (ts - lastTs) / 1000)
      lastTs = ts

      // Approach target (instant under reduced motion).
      const rate = dragging ? 18 : 5.2
      st.s = st.rm
        ? st.T
        : (() => {
            const next = st.s + (st.T - st.s) * (1 - Math.exp(-rate * dt))
            return Math.abs(st.T - next) < 1e-4 ? st.T : next
          })()

      // Rebase far-out positions back near the middle copy.
      const wrapBound = 4 * total
      if (st.s > wrapBound || st.s < -wrapBound) {
        const shift = Math.trunc(st.s / total) * total
        st.s -= shift
        st.T -= shift
      }

      // Current book width (interpolated between neighbours).
      const floorS = Math.floor(st.s)
      const frac = st.s - floorS
      st.dS =
        (st.widths[mod(floorS, count)] as number) * (1 - frac) +
        (st.widths[mod(floorS + 1, count)] as number) * frac

      const active = mod(Math.round(st.s), count)
      const activeBook = (booksRef.current[active] ?? list[active]) as Book
      if (st.centerId !== activeBook.id) {
        const firstCenter = st.centerId === null
        st.centerId = activeBook.id
        if (liveRef.current) {
          liveRef.current.textContent = `${activeBook.title ?? activeBook.name}, ${activeBook.author ?? ''}. ${STATUS_LABELS[statusOf(activeBook)]}.`
        }
        updateIndicator()
        if (firstCenter && !st.rm) {
          // Gentle entrance nudge is handled by CSS stage fade-in.
        }
      }

      const rect = fitEl.getBoundingClientRect()
      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2
      st.onCover =
        st.over &&
        !detailOpenRef.current &&
        Math.abs(st.mx - centerX) < 0.55 * st.dS &&
        Math.abs(st.my - centerY) < 0.55 * st.H &&
        Math.abs(st.T - st.s) < 0.3

      const tiltTargetY = st.onCover
        ? ((st.mx - centerX) / (0.55 * st.dS)) * 9
        : st.over
          ? ((st.mx - centerX) / rect.width) * 5
          : 0
      const tiltTargetX = st.onCover ? -((st.my - centerY) / (st.H / 2)) * 6 : 0
      const tiltLerp = 1 - Math.exp(-7 * dt)
      st.tiltY += (tiltTargetY - st.tiltY) * tiltLerp
      st.tiltX += (tiltTargetX - st.tiltX) * tiltLerp

      const liftLerp = st.rm ? 1 : 1 - Math.exp(-12 * dt)
      const hideBound = rect.width / 2 + 1.5 * st.dMax

      let anyLiftMoving = false
      tapesRef.current.forEach((tape, n) => {
        if (!tape) return
        const d = wrappedOffset(n, st.s, total)
        const pitch = st.ws + st.gap
        const smoothBias =
          Math.abs(d) <= 1
            ? (d + Math.sin(Math.PI * d) / Math.PI) / 2
            : 0.5 * Math.sign(d)
        const u = d * pitch + (st.dS - st.ws + 1.6 * st.gap) * smoothBias

        const liftTarget = st.hover === n && Math.abs(d) > 0.5 ? 1 : 0
        const nextLift = tape.lift + (liftTarget - tape.lift) * liftLerp
        tape.lift = Math.abs(liftTarget - nextLift) < 1e-3 ? liftTarget : nextLift
        if (tape.lift !== liftTarget) anyLiftMoving = true

        if (Math.abs(u) > hideBound) {
          if (tape.vis) {
            tape.el.style.visibility = 'hidden'
            tape.vis = false
          }
          return
        }
        if (!tape.vis) {
          tape.el.style.visibility = ''
          tape.vis = true
        }

        const linear = Math.max(0, 1 - Math.abs(d))
        const c = linear * linear * (3 - 2 * linear)
        const H = st.H
        tape.el.style.transform = `perspective(2200px) translate3d(${u}px, ${(-0.025 * c) * H - 0.045 * tape.lift * H}px, ${0.2 * c * H}px) rotateZ(${-4.5 * c}deg) rotateX(${st.tiltX * c}deg) rotateY(${-90 * c + st.tiltY * c}deg)`
        tape.el.style.zIndex = String(Math.round(100 - 4 * Math.abs(d)))
        tape.sp.style.setProperty('--shade', (0.55 * c).toFixed(3))
        tape.cv.style.setProperty('--shade', ((1 - c) * 0.5).toFixed(3))
      })

      if (firstFrame) {
        stageEl.classList.add('lh-ready')
        setReady(true)
        firstFrame = false
      }

      // Custom cursor easing.
      const cursorLerp = 1 - Math.exp(-16 * dt)
      st.cx += (st.mx - st.cx) * cursorLerp
      st.cy += (st.my - st.cy) * cursorLerp
      cursorEl.style.transform = `translate3d(${st.cx}px, ${st.cy}px, 0)`

      let nextClass = ''
      if (st.over && !detailOpenRef.current) {
        nextClass = 'on'
        if (st.onCover) nextClass += ' open'
        else if (
          st.hover >= 0 &&
          Math.abs(wrappedOffset(st.hover, st.s, total)) > 0.5
        ) {
          nextClass += ' spine'
        }
      }
      if (nextClass !== cursorClass) {
        cursorClass = nextClass
        cursorEl.className = `lh-cursor ${nextClass}`.trim()
      }

      const settled =
        !dragging &&
        !st.over &&
        Math.abs(st.T - st.s) <= 1e-4 &&
        Math.abs(st.tiltX) <= 1e-2 &&
        Math.abs(st.tiltY) <= 1e-2 &&
        !anyLiftMoving
      if (!settled) {
        raf = requestAnimationFrame(loop)
      }
    }
    raf = requestAnimationFrame(loop)

    return () => {
      if (raf) cancelAnimationFrame(raf)
      wakeRef.current = () => {}
      window.clearTimeout(wheelTimer)
      sectionEl.removeEventListener('wheel', onWheel)
      sectionEl.removeEventListener('pointerdown', onPointerDown)
      sectionEl.removeEventListener('click', onClick)
      sectionEl.removeEventListener('pointerover', onPointerOver)
      sectionEl.removeEventListener('pointerenter', onPointerEnter)
      sectionEl.removeEventListener('pointerleave', onPointerLeave)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', endDrag)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('resize', onResize)
      resizeObserver.disconnect()
      pillHandlers.forEach((off) => off())
      stageEl.classList.remove('lh-ready')
      setReady(false)
    }
    // Restart the engine when the book list identity changes; positions are
    // preserved via centerId above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booksKey])

  /* ------------------------------- Navigation ------------------------------- */
  function stepBy(delta: number) {
    const st = engineRef.current
    st.T = Math.round(st.T) + delta
    wakeRef.current()
  }

  const detailBook = detailIndex !== null ? (books[detailIndex] ?? null) : null
  const posterPalette =
    PALETTES[mod(detailIndex ?? 0, PALETTES.length)] ?? PALETTES[0]

  function handlePosterPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    const bookEl = posterBookRef.current
    if (!bookEl) return
    const rect = event.currentTarget.getBoundingClientRect()
    const nx = ((event.clientX - rect.left) / rect.width - 0.5) * 2
    const ny = ((event.clientY - rect.top) / rect.height - 0.5) * 2
    const ry = Math.max(-8, Math.min(8, nx * 8))
    const rx = Math.max(-6, Math.min(6, -ny * 6))
    bookEl.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`
  }

  function resetPosterTilt() {
    if (posterBookRef.current) {
      posterBookRef.current.style.transform = ''
    }
  }

  return (
    <div className="lh-page">
      <header className="lh-header">
        <div className="lh-header-bar">
          <button type="button" className="lh-brand" onClick={onGoLanding} aria-label="BookwormLens home">
            <BrandMark className="lh-logo" />
            <span className="lh-brand-name">BookwormLens</span>
          </button>

          <nav aria-label="Main pages" className="lh-nav-mobile">
            <span className="lh-nav-pill lh-nav-current" aria-current="page">Shelf</span>
            <button type="button" className="lh-nav-pill" onClick={onBackToReader}>Reader</button>
            <button type="button" className="lh-nav-pill" onClick={onGoLanding}>About</button>
          </nav>

          <span className="lh-header-spacer" />

          <nav aria-label="Pages" className="lh-nav-desktop">
            <span className="lh-nav-pill lh-nav-current" aria-current="page">Shelf</span>
            <button type="button" className="lh-nav-pill" onClick={onBackToReader}>Reader</button>
            <button type="button" className="lh-nav-pill" onClick={onGoLanding}>About</button>
          </nav>

          <button
            type="button"
            className="lh-header-icon"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Import a book"
            title="Import a book"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="lh-icon-sm">
              <path d="M12 5v14" />
              <path d="M5 12h14" />
            </svg>
          </button>
          {headerRight}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,application/epub+zip,.pdf,.epub,.docx"
            hidden
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) onImportBook(file)
              e.target.value = ''
            }}
          />
          <input
            ref={backupInputRef}
            type="file"
            accept=".zip,application/zip"
            hidden
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) onImportBackup(file)
              e.target.value = ''
            }}
          />
        </div>
      </header>

      <main className="lh-main">
        <div className="lh-title-row">
          <h1>My Shelf</h1>
          <p className="lh-title-links">
            <button type="button" className="lh-text-link" onClick={onOpenDiscover}>
              Discover books
            </button>
            <button type="button" className="lh-text-link" onClick={onUpgradeCovers}>
              Upgrade covers
            </button>
            <button type="button" className="lh-text-link" onClick={onExportLibrary}>
              Export library
            </button>
            <button type="button" className="lh-text-link" onClick={() => backupInputRef.current?.click()}>
              Import backup
            </button>
            <button type="button" className="lh-text-link" onClick={() => fileInputRef.current?.click()}>
              Import a book
            </button>
            <span className="lh-title-meta">
              {books.length} {books.length === 1 ? 'book' : 'books'}
            </span>
          </p>
        </div>

        <section aria-label="Book shelf" className="lh-section" ref={sectionRef}>
          <div role="group" aria-label="Book groups" className="lh-group-bar" ref={pillsRef}>
            <span className="lh-indicator" aria-hidden="true" ref={indicatorRef} />
            {GROUPS.map((group) => (
              <button
                key={group.key}
                type="button"
                data-g={group.key}
                className="lh-group-btn"
                disabled={
                  group.key !== 'all' && !books.some((b) => statusOf(b) === group.key)
                }
              >
                {group.label}
              </button>
            ))}
          </div>

          {books.length === 0 ? (
            <div className="lh-empty">
              <EmptyCodexGraphic className="empty-codex-svg" />
              <h2>The shelf is empty</h2>
              <p>Import a PDF, EPUB, or DOCX: we will fetch its real cover from the internet and put it here.</p>
              <button type="button" className="lh-btn-ink" onClick={() => fileInputRef.current?.click()}>
                Import your first book
              </button>
            </div>
          ) : (
            <>
              <div className="lh-fit" ref={fitRef}>
                <div className="lh-shelf" ref={shelfRef}>
                  <div className="lh-probe" ref={probeRef} aria-hidden="true" />
                  <div className={`lh-stage ${ready ? 'lh-ready' : ''}`} ref={stageRef}>
                    {Array.from({ length: totalTapes }, (_, i) => {
                      const book = books[i % books.length] as Book
                      const palette = PALETTES[i % PALETTES.length] as (typeof PALETTES)[number]
                      const status = statusOf(book)
                      return (
                        <div
                          key={`${book.id}-${i}`}
                          ref={tapeRefCallbacks[i]}
                          data-v={i}
                          className="lh-tape"
                          aria-hidden="true"
                          style={
                            {
                              '--bg': palette.bg,
                              '--fg': palette.fg,
                              '--band': palette.band,
                            } as Record<string, string>
                          }
                        >
                          <div className="lh-face lh-spine-face">
                            <i className="lh-band">{pad2((i % books.length) + 1)}</i>
                            <span className="lh-spine-title">{book.title ?? book.name}</span>
                            <span className="lh-spine-author">{book.author ?? (book.format ?? 'pdf').toUpperCase()}</span>
                          </div>
                          <div className="lh-face lh-cover-face">
                            {book.coverDataUrl ? (
                              <img src={book.coverDataUrl} alt="" draggable={false} className="lh-cover-img" />
                            ) : (
                              <div className="lh-cover-generated">
                                <span className="lh-cover-band" aria-hidden="true" />
                                <span className="lh-cover-title">{book.title ?? book.name}</span>
                                <span className="lh-cover-author">{book.author ?? STATUS_LABELS[status]}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>

              <div className="lh-arrows">
                <button
                  type="button"
                  aria-label="Previous book"
                  className="lh-arrow-btn"
                  onClick={() => stepBy(-1)}
                >
                  <svg viewBox="0 0 18 10" className="lh-arrow-svg" aria-hidden="true">
                    <path d="M5 1 L1 5 L5 9 M1 5 H17" />
                  </svg>
                </button>
                <button
                  type="button"
                  ref={openBookBtnRef}
                  className="lh-open-book-btn"
                  onClick={() => {
                    const st = engineRef.current
                    const active = mod(Math.round(st.s), books.length)
                    openDetail(active)
                  }}
                >
                  Open book
                </button>
                <button
                  type="button"
                  aria-label="Next book"
                  className="lh-arrow-btn"
                  onClick={() => stepBy(1)}
                >
                  <svg viewBox="0 0 18 10" className="lh-arrow-svg" aria-hidden="true">
                    <path d="M13 1 L17 5 L13 9 M17 5 H1" />
                  </svg>
                </button>
              </div>
              <p aria-live="polite" className="lh-sr-only" ref={liveRef} />
            </>
          )}
        </section>
      </main>

      <div className="lh-cursor" ref={cursorRef} aria-hidden="true">
        <span className="lh-cursor-ring" />
        <span className="lh-cursor-dot" />
        <span className="lh-cursor-label">Open</span>
      </div>

      <div
        ref={detailRef}
        role="dialog"
        aria-modal="true"
        aria-label={detailBook ? (detailBook.title ?? detailBook.name) : 'Book details'}
        className={`lh-detail ${detailBook ? 'lh-shown' : ''}`}
      >
        <button
          type="button"
          ref={closeBtnRef}
          onClick={closeDetail}
          className="lh-detail-close"
        >
          <CloseIcon /> Close
        </button>
        <p className="lh-detail-top-title" aria-hidden="true">My Shelf</p>

        {detailBook && (
          <>
            <div
              className="lh-poster"
              onPointerMove={handlePosterPointerMove}
              onPointerLeave={resetPosterTilt}
            >
              <div ref={posterBookRef} className="lh-poster-book3d">
                {detailBook.coverDataUrl ? (
                  <img
                    src={detailBook.coverDataUrl}
                    alt={`Cover of ${detailBook.title ?? detailBook.name}`}
                    className="lh-poster-img"
                  />
                ) : (
                  <div
                    className="lh-poster-generated"
                    style={{
                      backgroundColor: posterPalette.bg,
                      color: posterPalette.fg,
                    }}
                  >
                    <span className="lh-cover-title">{detailBook.title ?? detailBook.name}</span>
                    <span className="lh-cover-author">{detailBook.author ?? ''}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="lh-detail-body">
              <div className="lh-rise" style={{ animationDelay: '60ms' }}>
                <span className="lh-detail-kicker">
                  <span>{pad2((detailIndex ?? 0) + 1)}</span>
                  <span>{STATUS_LABELS[statusOf(detailBook)]}</span>
                </span>
              </div>
              <div className="lh-rise" style={{ animationDelay: '105ms' }}>
                <h2 className="lh-detail-title">{detailBook.title ?? detailBook.name}</h2>
              </div>
              <div className="lh-rise" style={{ animationDelay: '150ms' }}>
                <p className="lh-detail-summary">
                  {detailBook.author && <span>{detailBook.author}</span>}
                  <span>{(detailBook.format ?? 'pdf').toUpperCase()}</span>
                  <span>
                    {detailBook.pageCount}{' '}
                    {(detailBook.format ?? 'pdf') === 'pdf' ? 'pages' : 'chapters'}
                  </span>
                  {detailBook.pageCount > 0 && (
                    <span>
                      Page {detailBook.lastPage} of {detailBook.pageCount} ({Math.round((detailBook.lastPage / detailBook.pageCount) * 100)}%)
                    </span>
                  )}
                </p>
              </div>

              <ul className="lh-detail-list lh-rise" style={{ animationDelay: '195ms' }} aria-label="Book details">
                <li>
                  <span>Highlights</span>
                  <strong>{highlightCounts[detailBook.id] ?? 0}</strong>
                </li>
                <li>
                  <span>Notes</span>
                  <strong>{noteCounts[detailBook.id] ?? 0}</strong>
                </li>
                <li>
                  <span>Added</span>
                  <strong>{new Date(detailBook.addedAt).toLocaleDateString()}</strong>
                </li>
                <li>
                  <span>On shelf</span>
                  <strong>{STATUS_LABELS[statusOf(detailBook)]}</strong>
                </li>
              </ul>

              <div className="lh-rise lh-detail-actions" style={{ animationDelay: '240ms' }}>
                <button
                  type="button"
                  className="lh-btn-ink"
                  onClick={() => {
                    closeDetail()
                    onOpenBook(detailBook.id)
                  }}
                >
                  Read now
                </button>
                <button
                  type="button"
                  className="lh-btn-ghost"
                  onClick={() => onFetchCover(detailBook)}
                >
                  Get cover
                </button>
                <button
                  type="button"
                  className="lh-btn-ghost lh-btn-danger"
                  onClick={() => {
                    closeDetail()
                    onDeleteBook(detailBook.id)
                  }}
                >
                  Remove
                </button>
              </div>

              <div className="lh-rise lh-detail-status" style={{ animationDelay: '285ms' }}>
                <span id="lh-move-label">Move to shelf</span>
                <div className="lh-group-bar lh-detail-pills" role="group" aria-labelledby="lh-move-label">
                  {(['reading', 'want', 'finished'] as BookStatus[]).map((status) => (
                    <button
                      key={status}
                      type="button"
                      className="lh-group-btn"
                      data-on={statusOf(detailBook) === status || undefined}
                      aria-pressed={statusOf(detailBook) === status}
                      onClick={() => onSetStatus(detailBook.id, status)}
                    >
                      {STATUS_LABELS[status]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
