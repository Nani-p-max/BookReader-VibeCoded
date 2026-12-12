/** Mirrors the format detection in App.tsx `handleImportBook`. */
export function isSupportedBookFile(name: string, type: string): boolean {
  return (
    type === 'application/pdf' ||
    /\.pdf$/i.test(name) ||
    type === 'application/epub+zip' ||
    /\.epub$/i.test(name) ||
    type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    /\.docx$/i.test(name)
  )
}
