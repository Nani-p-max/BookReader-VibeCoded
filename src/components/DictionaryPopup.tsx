import type { AiDefinition } from '../types'
import { CloseIcon } from './icons'

interface DictionaryPopupProps {
  entry: AiDefinition | null
  loading: boolean
  word: string
  position: { x: number; y: number }
  onClose: () => void
}

const POPUP_WIDTH = 320
const POPUP_ESTIMATED_HEIGHT = 300

export function DictionaryPopup({ entry, loading, word, position, onClose }: DictionaryPopupProps) {
  const left =
    typeof window !== 'undefined'
      ? Math.max(8, Math.min(position.x, window.innerWidth - POPUP_WIDTH - 8))
      : position.x
  const top =
    typeof window !== 'undefined'
      ? Math.max(8, Math.min(position.y, window.innerHeight - POPUP_ESTIMATED_HEIGHT - 8))
      : position.y

  return (
    <div
      className="dictionary-popup"
      role="dialog"
      aria-modal="false"
      aria-label={`Definition for ${word}`}
      style={{ left, top }}
    >
      <div className="popup-header">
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
