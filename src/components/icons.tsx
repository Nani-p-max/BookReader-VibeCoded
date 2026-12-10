/* Small inline stroke icons (lucide-style paths, no dependency) so the
   PWA stays self-contained offline. Decorative by default: `aria-hidden`. */

interface IconProps {
  className?: string
}

function base(props: IconProps) {
  return {
    className: props.className,
    'aria-hidden': true as const,
    focusable: false,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    viewBox: '0 0 24 24',
  }
}

export function BookOpenIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
    </svg>
  )
}

export function SlidersIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <line x1="4" y1="21" x2="4" y2="14" />
      <line x1="4" y1="10" x2="4" y2="3" />
      <line x1="12" y1="21" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12" y2="3" />
      <line x1="20" y1="21" x2="20" y2="16" />
      <line x1="20" y1="12" x2="20" y2="3" />
      <line x1="2" y1="14" x2="6" y2="14" />
      <line x1="10" y1="8" x2="14" y2="8" />
      <line x1="18" y1="16" x2="22" y2="16" />
    </svg>
  )
}

export function CloseIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  )
}

export function HighlighterIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="m9 11-6 6v3h9l3-3" />
      <path d="m22 2-7 7" />
      <path d="m14 11 6-6" />
      <path d="m15 13 4 4" />
    </svg>
  )
}

export function BookMarkedIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M10 2v8l3-3 3 3V2" />
      <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
    </svg>
  )
}

export function NotebookPenIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4" />
      <path d="M2 6h4" />
      <path d="M2 10h4" />
      <path d="M2 14h4" />
      <path d="M2 18h4" />
      <path d="m18.4 5.6 2.5 2.5L14 15l-4 1 1-4Z" />
    </svg>
  )
}

export function SearchTextIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="m14.5 13.5-5-5" />
      <path d="m11 8 7 7" />
      <circle cx="10" cy="8" r="6" />
      <path d="M16.5 20.5h.01" />
    </svg>
  )
}

export function FileTextIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <path d="M10 9H8" />
      <path d="M16 13H8" />
      <path d="M16 17H8" />
    </svg>
  )
}

export function ListTreeIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M21 12h-8" />
      <path d="M21 6H8" />
      <path d="M21 18H8" />
      <path d="M3 6v4c0 1.1.9 2 2 2h3" />
      <path d="M13 12v4c0 1.1.9 2 2 2h6" />
    </svg>
  )
}

export function ExportIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  )
}

export function LockIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  )
}
