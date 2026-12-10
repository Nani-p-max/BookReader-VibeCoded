import { useState } from 'react'
import type { Highlight, Note } from '../types'

interface NotesPanelProps {
  notes: Note[]
  highlights: Highlight[]
  currentPage: number
  /** 'Page' for PDFs, 'Chapter' for EPUB/DOCX */
  locationLabel?: string
  onAddNote: (content: string, page: number, highlightId?: string) => void
  onUpdateNote: (note: Note) => void
  onDeleteNote: (noteId: string) => void
  onGoToPage: (page: number) => void
}

export function NotesPanel({
  notes,
  highlights,
  currentPage,
  locationLabel = 'Page',
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  onGoToPage,
}: NotesPanelProps) {
  const [draft, setDraft] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [linkingHighlight, setLinkingHighlight] = useState<string | null>(null)

  const sortedNotes = [...notes].sort((a, b) => b.updatedAt - a.updatedAt)
  const pageHighlights = highlights.filter((h) => h.page === currentPage)

  function handleAdd() {
    const content = draft.trim()
    if (!content) return
    onAddNote(content, currentPage, linkingHighlight ?? undefined)
    setDraft('')
    setLinkingHighlight(null)
  }

  function startEdit(note: Note) {
    setEditingId(note.id)
    setEditDraft(note.content)
  }

  function saveEdit(note: Note) {
    const content = editDraft.trim()
    if (!content) return
    onUpdateNote({ ...note, content, updatedAt: Date.now() })
    setEditingId(null)
    setEditDraft('')
  }

  return (
    <div className="notes-panel">
      <h2>Notes</h2>

      <div className="note-composer">
        <textarea
          aria-label={`Add a note for ${locationLabel.toLowerCase()} ${currentPage}`}
          placeholder={`Add a note for ${locationLabel.toLowerCase()} ${currentPage}…`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
        />
        {pageHighlights.length > 0 && (
          <div className="note-link-selector">
            <span className="note-link-label">Link to highlight:</span>
            <select
              value={linkingHighlight || ''}
              onChange={(e) => setLinkingHighlight(e.target.value || null)}
              className="highlight-select"
              aria-label="Link note to a highlight on this page"
            >
              <option value="">None</option>
              {pageHighlights.map((h) => (
                <option key={h.id} value={h.id}>
                  "{h.text.slice(0, 40)}…"
                </option>
              ))}
            </select>
          </div>
        )}
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!draft.trim()}
          onClick={handleAdd}
        >
          Add Note
        </button>
      </div>

      {sortedNotes.length === 0 ? (
        <p className="panel-empty">No notes yet. Select text and click Note, or write one above.</p>
      ) : (
        <ul className="note-list">
          {sortedNotes.map((note) => (
            <li key={note.id} className="note-item">
              <div className="note-meta">
                <button
                  type="button"
                  className="note-page-link"
                  onClick={() => onGoToPage(note.page)}
                >
                  {locationLabel} {note.page}
                </button>
                <span className="note-date">
                  {new Date(note.updatedAt).toLocaleDateString()}
                </span>
              </div>

              {editingId === note.id ? (
                <div className="note-edit">
                  <textarea
                    aria-label="Edit note"
                    autoFocus
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    rows={3}
                  />
                  <div className="note-edit-actions">
                    <button type="button" className="btn btn-sm" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => saveEdit(note)}>
                      Save
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="note-content">{note.content}</p>
                  {note.highlightId && <span className="note-linked-badge">Linked to highlight</span>}
                  <div className="note-actions">
                    <button type="button" onClick={() => startEdit(note)}>
                      Edit
                    </button>
                    <button type="button" onClick={() => onDeleteNote(note.id)}>
                      Delete
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
