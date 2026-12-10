# BookReader

A personal book reader with highlighting, dictionary lookup, and notes — all stored locally in your browser. No account, no server: your books never leave your device unless you choose to send a word (and its sentence) to an AI provider for an explanation.

## Features

- **Formats** — PDF (page-by-page), EPUB, and DOCX (both continuous-scroll, converted in the browser).
- **Library** — Import books of any size (stored in IndexedDB). Title/author/cover are read from each file's metadata, and the library can be searched and sorted by recent, title, size, or reading progress.
- **PDF reader** — Prev/Next, page-jump box, reading-progress %, fit-to-page / fit-to-width, zoom (buttons or `Ctrl` + `+`/`−`/`0`), arrow-key navigation, a clickable table of contents from the PDF outline, and a thumbnails panel.
- **EPUB/DOCX reader** — One continuous scroll through all chapters, a Contents drawer, scroll-progress %, and adjustable text size (A− / A+).
- **Highlight passages** — Select text and highlight in yellow, green, blue, or pink in any format. Highlights stay aligned at any zoom/font size. Click a highlight in the page (or the swatches in the panel) to recolour or delete it.
- **Word definitions** — Select a word and click **Define**. Uses the free [Dictionary API](https://dictionaryapi.dev/) by default, or an AI provider for a contextual explanation (see Settings).
- **Notes** — Add notes linked to pages (PDF) or chapters (EPUB/DOCX), optionally linked to a highlight; jump back from any note or highlight.
- **Export** — Download a book's highlights as a Markdown file.
- **Discover** — Search and download free public-domain classics (Project Gutenberg / Standard Ebooks) straight onto your shelf.
- **Backup** — Export your whole library (books + highlights + notes) as one zip from My Shelf, and import it back on any device/browser.
- **Installable PWA** — In Chrome/Edge, install BookReader as an app; it launches offline with your library intact.

## Getting started

```bash
cd BookReader
npm install
npm run dev
```

Open the URL shown in the terminal (usually `http://localhost:5173`).

For the installable/offline version, run a production build and serve it:

```bash
npm run build
npm run preview
```

## Usage

1. Click **Import Book** in the library sidebar and choose a PDF, EPUB, or DOCX file
2. Select a book from your library to open it (your place is saved automatically)
3. Select text in the reader — a toolbar appears with highlight colors, **Define**, and **Note**
4. Switch between **Notes** and **Highlights** tabs in the right panel
5. Use **Contents** (and **Pages** for PDFs) in the reader toolbar to navigate

### Keyboard shortcuts (PDF reader)

| Key | Action |
|---|---|
| `←` / `→` or `PgUp` / `PgDn` | Previous / next page |
| `Ctrl` + `+` / `−` | Zoom in / out |
| `Ctrl` + `0` | Reset zoom to your default |
| `Esc` | Close popups |

### AI definitions (optional)

In **Settings** (⚙), you can switch word definitions from the free dictionary to an AI provider:

- **Google Gemini** — free key from [Google AI Studio](https://aistudio.google.com/app/apikey)
- **OpenAI** — API key from OpenAI (e.g. `gpt-4o-mini`)
- **Anthropic Claude** — API key from Anthropic
- **OpenAI-compatible / local** — any endpoint speaking the OpenAI chat API (Ollama, LM Studio, Groq, …); the key is optional for local servers

**Define** sends the selected word *and its surrounding sentence* to the chosen provider so polysemous words are explained in context. If the provider is unreachable or no key is set, BookReader falls back to the free dictionary automatically.

Your key is stored only in this browser's localStorage and is sent only to the provider you selected.

## Tech stack

- React + TypeScript + Vite
- [pdf.js](https://mozilla.github.io/pdf.js/) for PDF rendering
- EPUB parsing via `fflate` (custom reader: spine/nav → sanitized chapters), DOCX conversion via `mammoth`
- IndexedDB for books (as blobs), highlights, and notes; localStorage for settings and the dictionary cache
- Hand-rolled service worker + web app manifest for PWA install/offline

## Notes

- Chrome, Edge, and Firefox are supported (the PWA install prompt appears in Chrome/Edge). No account, no cookies, no analytics.
- Deploying: see [DEPLOY.md](DEPLOY.md). The app is a static PWA with no server secrets — AI keys are bring-your-own-key, stored only in the visitor's browser.
- PDFs must contain a text layer for selection/highlighting to work; scanned image-only PDFs render as pictures.
- EPUB/DOCX book styles/scripts are stripped for safety, so books display in BookReader's own reading stylesheet; images embedded in the files are preserved.
- BookReader v1.0's localStorage-based library is not migrated — re-import your books.

## Development

```bash
npm run dev     # start the dev server
npm test        # unit tests (Vitest)
npm run lint    # ESLint
npm run build   # production build (type-check + bundle)
```
