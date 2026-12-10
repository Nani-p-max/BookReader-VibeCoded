import type { HighlightColor } from '../types'
import { HIGHLIGHT_COLORS } from '../types'

interface HighlightToolbarProps {
  position: { x: number; y: number }
  onHighlight: (color: HighlightColor) => void
}

const COLOR_LABELS: Record<HighlightColor, string> = {
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  pink: 'Pink',
}

/**
 * Selection toolbar shown after drag-selecting text: highlight colors only.
 * (Word meanings are looked up by double-clicking a word — see the readers'
 * double-click handlers.)
 */
export function HighlightToolbar({ position, onHighlight }: HighlightToolbarProps) {
  return (
    <div
      className="highlight-toolbar"
      role="toolbar"
      aria-label="Highlight selection"
      style={{ left: position.x, top: position.y }}
    >
      <div className="toolbar-colors">
        {HIGHLIGHT_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className={`color-btn color-${color}`}
            title={`Highlight ${COLOR_LABELS[color]}`}
            aria-label={`Highlight ${COLOR_LABELS[color]}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onHighlight(color)}
          />
        ))}
      </div>
    </div>
  )
}
