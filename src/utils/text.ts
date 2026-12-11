/**
 * Extract the sentence containing `selectedText` from a larger block of text
 * (e.g. the full text of a PDF page). Used to give the AI dictionary lookup
 * enough context to explain polysemous words correctly.
 *
 * Falls back to the selected text itself when it cannot be located.
 */
export function extractSentenceContext(
  fullText: string,
  selectedText: string,
  maxLength = 320,
): string {
  const normalizedFull = fullText.replace(/\s+/g, ' ').trim()
  const normalizedSelected = selectedText.replace(/\s+/g, ' ').trim()
  if (!normalizedSelected) return ''

  const index = normalizedFull.indexOf(normalizedSelected)
  if (index === -1) return normalizedSelected.slice(0, maxLength)

  const lookBack = 220
  let start = Math.max(0, index - lookBack)
  // Advance to just after the previous sentence terminator, if any.
  const before = normalizedFull.slice(start, index)
  const lastBreak = Math.max(
    before.lastIndexOf('. '),
    before.lastIndexOf('? '),
    before.lastIndexOf('! '),
    before.lastIndexOf('\n'),
  )
  if (lastBreak >= 0) start = start + lastBreak + 1

  let end = Math.min(normalizedFull.length, index + normalizedSelected.length + lookBack)
  const after = normalizedFull.slice(index + normalizedSelected.length, end)
  const terminator = after.search(/[.!?](\s|$)/)
  if (terminator >= 0) end = index + normalizedSelected.length + terminator + 1

  const sentence = normalizedFull.slice(start, end).trim()
  return sentence.length > maxLength ? sentence.slice(0, maxLength) : sentence
}

/** Extract the first plausible dictionary word from a selection. */
export function firstWordOf(text: string): string {
  const match = text.match(/[\p{L}][\p{L}\p{N}'’-]*/u)
  return match ? match[0] : text.trim()
}
