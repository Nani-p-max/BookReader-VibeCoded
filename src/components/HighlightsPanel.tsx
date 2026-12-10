import type { Highlight } from '../types'

interface HighlightsPanelProps {
  highlights: Highlight[]
  /** 'Page' for PDFs, 'Chapter' for EPUB/DOCX */
  locationLabel?: string
  onGoToPage: (page: number) => void
  onDeleteHighlight: (highlightId: string) => void
  onExport: () => void
  onRecolorHighlight: (highlightId: string, color: Highlight['color']) => void
}

const COLOR_LABELS: Record<Highlight['color'], string> = {
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  pink: 'Pink',
}

const SWATCHES: Highlight['color'][] = ['yellow', 'green', 'blue', 'pink']

export function HighlightsPanel({
  highlights,
  locationLabel = 'Page',
  onGoToPage,
  onDeleteHighlight,
  onExport,
  onRecolorHighlight,
}: HighlightsPanelProps) {
  const sorted = [...highlights].sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page
    return b.createdAt - a.createdAt
  })

  return (
    <div className="highlights-panel">
      <div className="highlights-header">
        <h2>Highlights</h2>
        {sorted.length > 0 && (
          <button type="button" className="btn btn-sm" onClick={onExport}>
            Export Markdown
          </button>
        )}
      </div>

      {sorted.length === 0 ? (
        <p className="panel-empty">
          Select text in the reader and pick a color to highlight passages.
        </p>
      ) : (
        <ul className="highlight-list">
          {sorted.map((highlight) => (
            <li key={highlight.id} className="highlight-item">
              <div className="highlight-meta">
                <button
                  type="button"
                  className="note-page-link"
                  onClick={() => onGoToPage(highlight.page)}
                >
                  {locationLabel} {highlight.page}
                </button>
                <span className={`highlight-badge badge-${highlight.color}`}>
                  {COLOR_LABELS[highlight.color]}
                </span>
                <span className="highlight-swatch-group">
                  {SWATCHES.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={`highlight-swatch color-${color} ${highlight.color === color ? 'selected' : ''}`}
                      title={`Recolour to ${COLOR_LABELS[color]}`}
                      aria-label={`Recolour highlight to ${COLOR_LABELS[color]}`}
                      aria-pressed={highlight.color === color}
                      onClick={() => onRecolorHighlight(highlight.id, color)}
                    />
                  ))}
                </span>
              </div>
              <blockquote className="highlight-text">"{highlight.text}"</blockquote>
              <button
                type="button"
                className="highlight-delete"
                aria-label={`Remove highlight: ${highlight.text.slice(0, 60)}`}
                onClick={() => onDeleteHighlight(highlight.id)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
