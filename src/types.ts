export type BookFormat = 'pdf' | 'epub' | 'docx'

/** Viewport rectangle a definition popup anchors to. */
export interface AnchorRect {
  left: number
  top: number
  right: number
  bottom: number
}

export type BookStatus = 'reading' | 'want' | 'finished'

export interface Book {
  id: string
  /** 'pdf' | 'epub' | 'docx'. Missing (older v1.0 records) means PDF. */
  format?: BookFormat
  /**
   * Shelf placement. Older records may not have it; readers then derive it
   * from lastPage/pageCount (see ShelfPage).
   */
  status?: BookStatus
  /** Original file name without the .pdf/.epub/.docx extension */
  name: string
  /** Title extracted from PDF metadata, if present */
  title?: string
  author?: string
  pageCount: number
  lastPage: number
  addedAt: number
  fileSize?: number
  /** Small JPEG data URL rendered from page 1, used as a cover thumbnail */
  coverDataUrl?: string
}

export interface Highlight {
  id: string
  bookId: string
  page: number
  text: string
  color: HighlightColor
  /**
   * Selection rectangles normalized to the page: x/y are the top-left and
   * width/height are fractions (0–1) of the page container size. This keeps
   * highlights aligned at any zoom level.
   */
  rects: HighlightRect[]
  /**
   * For reflowable formats (EPUB/DOCX) the anchor is a text range inside a
   * chapter instead of page rectangles. `page` then holds the 1-based
   * chapter number.
   */
  anchor?: TextAnchor
  createdAt: number
}

/** Location of a highlight in a reflowable (EPUB/DOCX) chapter. */
export interface TextAnchor {
  chapterIndex: number
  /** Offsets into the chapter's whitespace-normalized text */
  start: number
  end: number
  quote: string
  /** Up to ~80 characters of context before/after the quote, used to relocate
   *  the highlight if offsets no longer line up. */
  prefix: string
  suffix: string
}

export interface HighlightRect {
  x: number
  y: number
  width: number
  height: number
}

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink'

export const HIGHLIGHT_COLORS: HighlightColor[] = ['yellow', 'green', 'blue', 'pink']

export interface Note {
  id: string
  bookId: string
  page: number
  content: string
  highlightId?: string
  createdAt: number
  updatedAt: number
}

export interface DictionaryEntry {
  word: string
  phonetic?: string
  meanings: {
    partOfSpeech: string
    definitions: { definition: string; example?: string }[]
    example?: string
  }[]
}

export interface AiDefinition {
  word: string
  explanation: string
  simpleMeaning: string
  exampleSentence?: string
  synonyms?: string[]
}
