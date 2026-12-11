import type { HighlightColor } from '../types'
import { HIGHLIGHT_COLORS } from '../types'

interface HighlightToolbarProps {
  position: { x: number; y: number }
  onHighlight: (color: HighlightColor) => void
  /** Mouse selections get Note; touch selections additionally get Sentence/Copy. */
  onNote?: () => void
  onExpandSentence?: () => void
  onCopy?: () => void
}

const COLOR_LABELS: Record<HighlightColor, string> = {
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  pink: 'Pink',
}

/**
 * Selection toolbar after drag-selecting text: highlight colours, plus
 * Note always, and Sentence/Copy on touch selections (multi-line sentence
 * handling is unreliable with native touch handles alone).
 */
export function HighlightToolbar({
  position,
  onHighlight,
  onNote,
  onExpandSentence,
  onCopy,
}: HighlightToolbarProps) {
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
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onHighlight(color)}
          />
        ))}
      </div>
      {(onExpandSentence || onCopy || onNote) && <div className="toolbar-divider" />}
      {onExpandSentence && (
        <button
          type="button"
          className="toolbar-action"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onExpandSentence}
          title="Expand selection to the full sentence"
        >
          Sentence
        </button>
      )}
      {onCopy && (
        <button
          type="button"
          className="toolbar-action"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onCopy}
          title="Copy selected text"
        >
          Copy
        </button>
      )}
      {onNote && (
        <button
          type="button"
          className="toolbar-action"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onNote}
          title="Add a note for this selection"
        >
          Note
        </button>
      )}
    </div>
  )
}
