import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'

// Import-time parsing runs before PdfViewer loads, so the worker must be
// configured here too — otherwise getDocument throws
// 'No "GlobalWorkerOptions.workerSrc" specified' on a fresh session.
GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

export interface PdfInfo {
  pageCount: number
  title?: string
  author?: string
  /** JPEG data URL of the rendered first page (for the library cover) */
  coverDataUrl?: string
}

/**
 * Loads a PDF once on import to harvest metadata: page count, embedded
 * title/author, and a small cover image rendered from page 1.
 * The caller should pass a copy of the buffer if it still needs the original.
 */
export async function getPdfInfo(data: ArrayBuffer): Promise<PdfInfo> {
  const doc = await getDocument({ data: new Uint8Array(data) }).promise
  try {
    let title: string | undefined
    let author: string | undefined
    try {
      const metadata = await doc.getMetadata()
      const info = metadata.info as { Title?: string; Author?: string } | undefined
      title = info?.Title?.trim() || undefined
      author = info?.Author?.trim() || undefined
    } catch {
      // Metadata is optional; ignore failures.
    }

    let coverDataUrl: string | undefined
    try {
      const firstPage = await doc.getPage(1)
      const baseViewport = firstPage.getViewport({ scale: 1 })
      // Render the cover at high resolution (900px) so it stays sharp on
      // the 3D shelf and detail poster, including on retina displays.
      const scale = 900 / baseViewport.width
      const viewport = firstPage.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const context = canvas.getContext('2d')
      if (context) {
        await firstPage.render({ canvasContext: context, viewport, canvas }).promise
        coverDataUrl = canvas.toDataURL('image/jpeg', 0.82)
      }
    } catch {
      // A missing cover is fine; the library falls back to an icon.
    }

    return { pageCount: doc.numPages, title, author, coverDataUrl }
  } finally {
    await doc.destroy().catch(() => undefined)
  }
}
