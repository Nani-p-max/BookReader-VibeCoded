interface BrandMarkProps {
  className?: string
}

/**
 * Architectural BookwormLens mark: iron-slate folio frame, crisp alabaster
 * pages, functional highlight bar, and a vermilion optical loupe ring.
 */
export function BrandMark({ className }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="12"
        fill="var(--color-ink)"
      />
      <path
        d="M14 16h11.5A6.5 6.5 0 0 1 32 22.5v23A5 5 0 0 0 27 41H14z"
        fill="var(--color-surface)"
      />
      <path
        d="M50 16H38.5A6.5 6.5 0 0 0 32 22.5v23a5 5 0 0 1 5-4.5H50z"
        fill="var(--color-surface)"
      />
      <path
        d="M19 23h7.5M19 29h7.5M37.5 23H45M37.5 29H45"
        stroke="var(--color-ink)"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <rect
        x="18.5"
        y="33.5"
        width="10"
        height="3.6"
        rx="1.8"
        fill="var(--sw-yellow)"
      />
      <circle
        cx="41.5"
        cy="38.5"
        r="10"
        fill="var(--color-accent-soft)"
        stroke="var(--color-accent)"
        strokeWidth="3.2"
      />
      <path
        d="M48.5 45.5 54 51"
        stroke="var(--color-accent)"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  )
}

/**
 * Hairline 1px isometric open-codex figure for empty reader and shelf states.
 * Pure geometry: rounded silhouette plates, spine crease, and one vermilion
 * optical bookmark stroke; no text inside the drawing.
 */
export function EmptyCodexGraphic({ className }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 240 160"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {/* Isometric desk registration plate */}
      <path
        d="M120 144 26 96a6 6 0 0 1 0-10.6L114 40a12 12 0 0 1 12 0l88 45.4a6 6 0 0 1 0 10.6l-94 48Z"
        fill="var(--color-surface-2)"
        stroke="var(--color-rule-strong)"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      {/* Hardcover base */}
      <path
        d="M120 132 42 92V84l78 40 78-40v8l-78 40Z"
        fill="var(--color-ink)"
        stroke="var(--color-ink)"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      {/* Left leaf */}
      <path
        d="M120 124 46 86a4 4 0 0 1-2-3.5V48a4 4 0 0 1 5.8-3.6L120 80v44Z"
        fill="var(--color-surface)"
        stroke="var(--color-ink)"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      {/* Right leaf */}
      <path
        d="M120 124l74-38a4 4 0 0 0 2-3.5V48a4 4 0 0 0-5.8-3.6L120 80v44Z"
        fill="var(--color-surface)"
        stroke="var(--color-ink)"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      {/* Inner page crease & subtle folio rules */}
      <path
        d="M120 80v44"
        stroke="var(--color-rule-strong)"
        strokeWidth="1"
      />
      <path
        d="M60 61l44 22.5M60 72l36 18.5M180 61l-44 22.5M180 72l-30 15.5"
        stroke="var(--color-rule-strong)"
        strokeWidth="1"
        strokeLinecap="round"
      />
      {/* Single vermilion accent: bookmark ribbon & reading reticle */}
      <path
        d="M120 124v19l5.5-4 5.5 4v-24.7"
        fill="var(--color-accent)"
        stroke="var(--color-accent-dark)"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <circle
        cx="157"
        cy="75"
        r="12"
        stroke="var(--color-accent)"
        strokeWidth="1.5"
      />
      <path
        d="M165.5 83.5 174 92"
        stroke="var(--color-accent)"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  )
}
