import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { AiDefinition, AnchorRect } from '../types'
import { CloseIcon } from './icons'

export type { AnchorRect }

interface DictionaryPopupProps {
  entry: AiDefinition | null
  loading: boolean
  word: string
  /** Word rectangle the definition belongs to; popup is placed near it. */
  anchor: AnchorRect
  /** Increment to force re-placement (e.g. when the same word is looked up again). */
  nonce: number
  onClose: () => void
}

interface Placed {
  left: number
  top: number
  maxHeight: number
}

const MARGIN = 8

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

/**
 * Non-modal, draggable definition popup. It never blocks the page: there is
 * no overlay, the reader behind it stays scrollable, and the popup itself
 * can be dragged by its header to anywhere on screen (or recentered on the
 * word with a double-click/dblclick on the header).
 */
export function DictionaryPopup({ entry, loading, word, anchor, nonce, onClose }: DictionaryPopupProps) {
  const popupRef = useRef<HTMLDivElement>(null)
  const [placement, setPlacement] = useState<{ pos: Placed; nonce: number } | null>(null)
  const dragRef = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null)
  const rafRef = useRef(0)

  const placeNearAnchor = () => {
    const el = popupRef.current
    if (!el) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const w = el.offsetWidth
    const h = el.offsetHeight
    const centerX = (anchor.left + anchor.right) / 2
    const left = clamp(centerX - w / 2, MARGIN, vw - w - MARGIN)

    const belowTop = Math.round(anchor.bottom + 8)
    const aboveTop = Math.round(anchor.top - 8 - h)
    let top: number
    if (belowTop + h <= vh - MARGIN) {
      top = belowTop
    } else if (aboveTop >= MARGIN) {
      top = aboveTop
    } else {
      // Neither side fits fully: use the roomier side and scroll internally.
      top = belowTop > vh - MARGIN - h ? Math.max(MARGIN, vh - MARGIN - h) : belowTop
      top = clamp(top, MARGIN, vh - MARGIN - 80)
    }
    setPlacement({
      pos: { left: Math.round(left), top: Math.round(top), maxHeight: Math.max(140, vh - top - MARGIN) },
      nonce,
    })
  }

  // Measure and place on mount / new lookup. Deferred one frame so the
  // popup is hidden (previous placement is nonce-scoped) while measuring.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(placeNearAnchor)
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word, anchor.left, anchor.top, anchor.right, anchor.bottom, nonce])

  useEffect(() => {
    function onResize() {
      const el = popupRef.current
      if (!el) return
      setPlacement((prev) => {
        if (!prev) return prev
        const w = el.offsetWidth
        const top = clamp(prev.pos.top, MARGIN, window.innerHeight - 80)
        return {
          ...prev,
          pos: {
            left: clamp(prev.pos.left, MARGIN, window.innerWidth - w - MARGIN),
            top,
            maxHeight: Math.max(140, window.innerHeight - top - MARGIN),
          },
        }
      })
    }
    window.addEventListener('resize', onResize)
    window.visualViewport?.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.visualViewport?.removeEventListener('resize', onResize)
      cancelAnimationFrame(rafRef.current)
    }
  }, [])

  function handleHeaderPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.target as Element).closest('button')) return
    const el = popupRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    dragRef.current = {
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  function handleHeaderPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    const el = popupRef.current
    if (!drag || event.pointerId !== drag.pointerId || !el) return
    const { clientX, clientY } = event
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      const w = el.offsetWidth
      setPlacement((prev) => {
        if (!prev) return prev
        const top = clamp(clientY - drag.offsetY, MARGIN, window.innerHeight - 60)
        return {
          ...prev,
          pos: {
            left: clamp(clientX - drag.offsetX, MARGIN, window.innerWidth - w - MARGIN),
            top,
            maxHeight: Math.max(140, window.innerHeight - top - MARGIN),
          },
        }
      })
    })
  }

  function endDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null
  }

  const activePos = placement?.nonce === nonce ? placement.pos : null

  return (
    <div
      ref={popupRef}
      className="dictionary-popup"
      role="dialog"
      aria-modal="false"
      aria-label={`Definition for ${word}`}
      style={
        activePos
          ? { left: activePos.left, top: activePos.top, maxHeight: activePos.maxHeight, visibility: 'visible' }
          : { left: MARGIN, top: MARGIN, visibility: 'hidden' }
      }
    >
      <div
        className="popup-header popup-drag-handle"
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={placeNearAnchor}
        title="Drag to move · Double-click to recenter on the word"
      >
        <h3>{word}</h3>
        <button type="button" className="popup-close" onClick={onClose} aria-label="Close definition">
          <CloseIcon />
        </button>
      </div>
      <div className="popup-body" aria-live="polite">
        {loading && <p className="popup-loading">Looking up definition…</p>}
        {!loading && !entry && <p className="popup-empty">No definition found for "{word}"</p>}
        {!loading && entry && (
          <>
            <p className="popup-phonetic">{entry.simpleMeaning}</p>
            <div className="ai-explanation">
              <p className="popup-label">Explanation</p>
              <p className="ai-text">{entry.explanation}</p>
            </div>
            {entry.exampleSentence && (
              <p className="popup-example">
                <span className="example-label">Example:</span> "{entry.exampleSentence}"
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
