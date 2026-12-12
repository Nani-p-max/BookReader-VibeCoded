import '@fontsource/cormorant-garamond/400.css'
import '@fontsource/cormorant-garamond/500.css'
import '@fontsource/cormorant-garamond/600.css'
import '@fontsource/cormorant-garamond/400-italic.css'
import '@fontsource-variable/newsreader'
import './landing/lanternLanding.css'

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { Book } from '../types'
import {
  computeOpeningProgress,
  computeSceneState,
  detectWebGLSupport,
  OPENING_DURATION_MS,
} from './landing/lanternMath'
import {
  FallbackDualFigures,
  FallbackSocratesFigure,
  LanternFallbackStage,
} from './landing/LanternFallbackStage'
import {
  findPassageDefinition,
  SCENE2_TOKENS,
  SCENE3_PASSAGE,
  type WordDefinition,
} from './landing/samplePassage'

const LanternScene3D = lazy(() => import('./landing/LanternScene3D'))

export interface LandingPageProps {
  bookCount: number
  hasActiveBook: boolean
  books?: Book[]
  onEnterReader: () => void
  onImportBook: (file: File) => void
  installAvailable: boolean
  onInstall: () => void
}

function getReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function getCompactViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(max-width: 768px)').matches
}

function getCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(pointer: coarse)').matches
}

export function LandingPage({
  bookCount,
  hasActiveBook,
  onEnterReader,
  installAvailable,
  onInstall,
}: LandingPageProps) {
  const pageRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const passageBoxRef = useRef<HTMLDivElement>(null)
  const lastWordTriggerRef = useRef<HTMLElement | null>(null)

  const [reducedMotion, setReducedMotion] = useState<boolean>(() => getReducedMotion())
  const [isCompact, setIsCompact] = useState<boolean>(() => getCompactViewport())
  const [isCoarsePointer, setIsCoarsePointer] = useState<boolean>(() => getCoarsePointer())
  const [webglReady, setWebglReady] = useState<boolean>(() => detectWebGLSupport())
  const [introDone, setIntroDone] = useState<boolean>(() => getReducedMotion())
  const [isInView, setIsInView] = useState<boolean>(true)
  const [isTabVisible, setIsTabVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  )

  // Scene 2 interactive word definition popover state
  const [activeDef, setActiveDef] = useState<{
    def: WordDefinition
    anchorTop: number
    anchorLeft: number
  } | null>(null)

  const ignitionRef = useRef<number>(reducedMotion ? 1 : 0)
  const scrollProgressRef = useRef<number>(0)
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 })

  const skipIntro = useCallback(() => {
    ignitionRef.current = 1
    if (pageRef.current) {
      pageRef.current.style.setProperty('--lantern-ignition', '1')
    }
    setIntroDone(true)
  }, [])

  // Subscribe to prefers-reduced-motion, viewport breakpoint, and coarse pointer changes.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return

    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const compactMq = window.matchMedia('(max-width: 768px)')
    const coarseMq = window.matchMedia('(pointer: coarse)')

    const onMotionChange = () => {
      const reduced = motionMq.matches
      setReducedMotion(reduced)
      if (reduced) skipIntro()
    }
    const onCompactChange = () => setIsCompact(compactMq.matches)
    const onCoarseChange = () => setIsCoarsePointer(coarseMq.matches)

    motionMq.addEventListener('change', onMotionChange)
    compactMq.addEventListener('change', onCompactChange)
    coarseMq.addEventListener('change', onCoarseChange)
    return () => {
      motionMq.removeEventListener('change', onMotionChange)
      compactMq.removeEventListener('change', onCompactChange)
      coarseMq.removeEventListener('change', onCoarseChange)
    }
  }, [skipIntro])

  // Pause 3D rendering when tab is hidden or landing main container is off-screen.
  useEffect(() => {
    const onVisibility = () => setIsTabVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVisibility)

    const node = mainRef.current ?? stageRef.current
    let observer: IntersectionObserver | null = null
    if (node && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0]
          if (entry) setIsInView(entry.isIntersecting)
        },
        { threshold: 0.02 },
      )
      observer.observe(node)
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      observer?.disconnect()
    }
  }, [])

  // < 2.5s opening lantern ignition envelope, skippable anytime.
  useEffect(() => {
    if (reducedMotion || introDone) {
      ignitionRef.current = 1
      if (pageRef.current) {
        pageRef.current.style.setProperty('--lantern-ignition', '1')
      }
      return
    }

    let rafId = 0
    const start = performance.now()

    const tick = (now: number) => {
      const progress = computeOpeningProgress(now - start, OPENING_DURATION_MS)
      ignitionRef.current = progress
      if (pageRef.current) {
        pageRef.current.style.setProperty('--lantern-ignition', progress.toFixed(4))
      }
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick)
      } else {
        setIntroDone(true)
      }
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [reducedMotion, introDone])

  // Continuous GSAP ScrollTrigger (lazy-loaded) driving Scenes 1 -> 5 without scroll hijacking.
  useEffect(() => {
    const mainEl = mainRef.current
    const pageEl = pageRef.current
    if (!mainEl || !pageEl) return

    if (reducedMotion) {
      pageEl.style.setProperty('--s3-highlight', '1')
      pageEl.style.setProperty('--s3-note', '1')
      pageEl.style.setProperty('--oxblood-mix', '0')
      return
    }

    let cancelled = false
    let cleanup: (() => void) | undefined

    ;(async () => {
      const [{ default: gsap }, { ScrollTrigger }] = await Promise.all([
        import('gsap'),
        import('gsap/ScrollTrigger'),
      ])
      if (cancelled) return
      gsap.registerPlugin(ScrollTrigger)

      const ctx = gsap.context(() => {
        ScrollTrigger.create({
          trigger: mainEl,
          start: 'top top',
          end: 'bottom bottom',
          scrub: 0.55,
          onUpdate: (self) => {
            const p = self.progress * 4
            scrollProgressRef.current = p
            const s = computeSceneState(p)
            pageEl.style.setProperty('--s3-highlight', s.highlightSweep.toFixed(4))
            pageEl.style.setProperty('--s3-note', s.noteReveal.toFixed(4))
            pageEl.style.setProperty('--oxblood-mix', s.oxbloodMix.toFixed(4))
            if (p > 0.08 && !introDone) {
              skipIntro()
            }
          },
        })
      }, pageRef)

      cleanup = () => ctx.revert()
    })()

    return () => {
      cancelled = true
      cleanup?.()
    }
  }, [introDone, reducedMotion, skipIntro])

  const closeWordDefinition = useCallback((restoreFocus: boolean) => {
    setActiveDef(null)
    if (restoreFocus && lastWordTriggerRef.current) {
      lastWordTriggerRef.current.focus({ preventScroll: true })
    }
  }, [])

  // Escape or outside click dismisses the Scene 2 definition popover.
  useEffect(() => {
    if (!activeDef) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeWordDefinition(true)
    }
    const onDocClick = (e: MouseEvent) => {
      if (
        passageBoxRef.current &&
        !passageBoxRef.current.contains(e.target as Node)
      ) {
        closeWordDefinition(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onDocClick)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onDocClick)
    }
  }, [activeDef, closeWordDefinition])

  // Pointer tracking for subtle <= 6deg spherical camera orbit.
  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (reducedMotion || e.pointerType === 'touch') return
      const w = window.innerWidth || 1
      const h = window.innerHeight || 1
      pointerRef.current.x = (e.clientX / w) * 2 - 1
      pointerRef.current.y = -((e.clientY / h) * 2 - 1)
    },
    [reducedMotion],
  )

  const handleWebGLFailure = useCallback(() => {
    setWebglReady(false)
  }, [])

  const openWordDefinition = useCallback(
    (key: string, el: HTMLElement) => {
      const def = findPassageDefinition(key)
      const box = passageBoxRef.current
      if (!def || !box) return
      const boxRect = box.getBoundingClientRect()
      const wordRect = el.getBoundingClientRect()
      const relativeTop = wordRect.bottom - boxRect.top + 12
      const relativeLeft = Math.min(
        Math.max(0, wordRect.left - boxRect.left),
        Math.max(0, boxRect.width - 310),
      )
      lastWordTriggerRef.current = el
      setActiveDef({ def, anchorTop: relativeTop, anchorLeft: relativeLeft })
    },
    [],
  )

  const isReturning = hasActiveBook || bookCount > 0
  const useWebGL = webglReady && !reducedMotion
  const isCanvasActive = useWebGL && isInView && isTabVisible

  return (
    <div
      ref={pageRef}
      className={`lantern-page${introDone ? ' is-settled' : ''}${reducedMotion ? ' is-reduced' : ''}${!useWebGL ? ' is-fallback' : ''}`}
      style={
        {
          '--lantern-ignition': reducedMotion ? '1' : '0',
          '--s3-highlight': reducedMotion ? '1' : '0',
          '--s3-note': reducedMotion ? '1' : '0',
          '--oxblood-mix': '0',
        } as React.CSSProperties
      }
      onPointerMove={handlePointerMove}
      onClick={() => {
        if (!introDone) skipIntro()
      }}
      onKeyDown={(e) => {
        if (!introDone && e.key !== 'Tab') skipIntro()
      }}
    >
      <a className="lantern-skip-link" href="#lantern-main">
        Skip to content
      </a>

      {/* Fixed 3D Cinema Stage (only mounted when WebGL & motion are enabled) */}
      {useWebGL && (
        <div ref={stageRef} className="lantern-stage" aria-hidden="true">
          <Suspense fallback={<LanternFallbackStage reducedMotion={false} />}>
            <LanternScene3D
              ignitionRef={ignitionRef}
              scrollProgressRef={scrollProgressRef}
              pointerRef={pointerRef}
              isActive={isCanvasActive}
              isCompact={isCompact}
              onWebGLFailure={handleWebGLFailure}
            />
          </Suspense>
          <div className="lantern-stage-vignette" />
        </div>
      )}

      {/* Minimal top chrome */}
      <header className="lantern-header">
        <span className="lantern-wordmark">BookwormLens</span>
        <div className="lantern-header-actions">
          {!introDone && (
            <button
              type="button"
              className="lantern-skip-intro"
              onClick={(e) => {
                e.stopPropagation()
                skipIntro()
              }}
            >
              Skip intro
            </button>
          )}
          <button
            type="button"
            className="lantern-header-link"
            onClick={(e) => {
              e.stopPropagation()
              onEnterReader()
            }}
          >
            {isReturning ? 'Return to library' : 'Open your library'}
          </button>
        </div>
      </header>

      <main ref={mainRef} id="lantern-main" className="lantern-main">
        {/* Scene 1: Lantern */}
        <section
          className="lantern-scene lantern-scene-1"
          aria-labelledby="scene-1-heading"
        >
          {!useWebGL && <LanternFallbackStage reducedMotion={reducedMotion} />}
          <div className="lantern-scene-1-inner">
            <div className="lantern-copy-col">
              <h1 id="scene-1-heading" className="lantern-headline">
                Read closely, keep what matters.
              </h1>
              <p className="lantern-subcopy">
                PDF, EPUB and DOCX with highlights, definitions and notes — stored in your browser.
              </p>

              <div className="lantern-cta-row">
                <button
                  type="button"
                  className="lantern-btn-primary"
                  onClick={(e) => {
                    e.stopPropagation()
                    onEnterReader()
                  }}
                >
                  Open your library
                </button>
                {installAvailable && (
                  <button
                    type="button"
                    className="lantern-btn-ghost"
                    onClick={(e) => {
                      e.stopPropagation()
                      onInstall()
                    }}
                  >
                    Install app
                  </button>
                )}
              </div>
            </div>

            <div className="lantern-statue-spacer" aria-hidden="true" />
          </div>
        </section>

        {/* Scene 2: Look it up */}
        <section
          id="scene-lookup"
          className="lantern-scene lantern-scene-2"
          aria-labelledby="scene-2-heading"
        >
          <div className="lantern-scene-2-inner">
            <h2 id="scene-2-heading" className="lantern-section-title">
              Meanings, without leaving the page.
            </h2>

            <div ref={passageBoxRef} className="lantern-passage-shell">
              <p className="lantern-passage-text">
                {SCENE2_TOKENS.map((token, idx) =>
                  token.type === 'text' ? (
                    <span key={`t-${idx}`}>{token.value}</span>
                  ) : (
                    <button
                      key={token.key}
                      type="button"
                      className={`lantern-word-btn${
                        activeDef?.def.key === token.key ? ' is-active' : ''
                      }`}
                      aria-expanded={activeDef?.def.key === token.key}
                      onDoubleClick={(e) => {
                        e.stopPropagation()
                        openWordDefinition(token.key, e.currentTarget)
                      }}
                      onClick={(e) => {
                        e.stopPropagation()
                        // Open immediately on touch/keyboard or when switching words;
                        // desktop mouse double-click also opens reliably.
                        if (
                          e.detail === 0 ||
                          isCompact ||
                          isCoarsePointer ||
                          activeDef !== null
                        ) {
                          openWordDefinition(token.key, e.currentTarget)
                        }
                      }}
                    >
                      {token.value}
                    </button>
                  ),
                )}
              </p>

              <p className="lantern-passage-hint">
                Double-click or tap any underlined word to read its meaning in context.
              </p>

              {activeDef && (
                <div
                  className="lantern-def-popover"
                  role="dialog"
                  aria-label={`Definition of ${activeDef.def.word}`}
                  style={
                    isCompact
                      ? undefined
                      : {
                          top: `${activeDef.anchorTop}px`,
                          left: `${activeDef.anchorLeft}px`,
                        }
                  }
                >
                  <div className="lantern-def-head">
                    <div>
                      <strong className="lantern-def-word">{activeDef.def.word}</strong>
                      <span className="lantern-def-pos">{activeDef.def.partOfSpeech}</span>
                    </div>
                    <button
                      type="button"
                      className="lantern-def-close"
                      aria-label="Close definition"
                      onClick={(e) => {
                        e.stopPropagation()
                        closeWordDefinition(true)
                      }}
                    >
                      ×
                    </button>
                  </div>
                  <p className="lantern-def-meaning">{activeDef.def.meaning}</p>
                  <p className="lantern-def-context">{activeDef.def.inContext}</p>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Scene 3: Keep it */}
        <section
          id="scene-keep"
          className="lantern-scene lantern-scene-3"
          aria-labelledby="scene-3-heading"
        >
          <div className="lantern-scene-3-inner">
            <div className="lantern-keep-col">
              <h2 id="scene-3-heading" className="lantern-section-title">
                Mark the line. Add your thought.
              </h2>

              <blockquote className="lantern-keep-quote">
                <span>{SCENE3_PASSAGE.before}</span>
                <mark className="lantern-scroll-highlight">
                  {SCENE3_PASSAGE.highlightedSentence}
                </mark>
                <span>{SCENE3_PASSAGE.after}</span>
              </blockquote>

              <aside className="lantern-attached-note" aria-label="Attached margin note">
                <div className="lantern-note-meta">
                  <span>{SCENE3_PASSAGE.noteLocation}</span>
                  <span>{SCENE3_PASSAGE.noteLabel}</span>
                </div>
                <p className="lantern-note-body">{SCENE3_PASSAGE.noteBody}</p>
              </aside>
            </div>

            <div className="lantern-statue-spacer" aria-hidden="true">
              {!useWebGL && <FallbackSocratesFigure />}
            </div>
          </div>
        </section>

        {/* Scene 4: Yours */}
        <section
          id="scene-yours"
          className="lantern-scene lantern-scene-4"
          aria-labelledby="scene-4-heading"
        >
          <div className="lantern-scene-4-inner">
            <h2 id="scene-4-heading" className="lantern-yours-headline">
              Your books stay on your device.
            </h2>
            <p className="lantern-yours-subcopy">
              PDF, EPUB and DOCX, stored in your browser.
            </p>
          </div>
        </section>

        {/* Scene 5: Begin */}
        <section
          id="scene-begin"
          className="lantern-scene lantern-scene-5"
          aria-labelledby="scene-5-heading"
        >
          {!useWebGL && <FallbackDualFigures />}
          <div className="lantern-scene-5-inner">
            <h2 id="scene-5-heading" className="lantern-begin-headline">
              Open a book and begin.
            </h2>
            <div className="lantern-cta-row lantern-cta-centered">
              <button
                type="button"
                className="lantern-btn-primary"
                onClick={(e) => {
                  e.stopPropagation()
                  onEnterReader()
                }}
              >
                Open your library
              </button>
            </div>
          </div>

          <footer className="lantern-footer">
            <span>BookwormLens</span>
            <span>Local-first reader for PDF, EPUB and DOCX</span>
          </footer>
        </section>
      </main>
    </div>
  )
}

export default LandingPage
