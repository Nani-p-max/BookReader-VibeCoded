import type { AiDefinition, DictionaryEntry } from '../types'
import type { AiSettings } from './settings'

/**
 * AI explanation providers behind one interface.
 * Every provider receives the same tutoring prompt and is expected to reply
 * with the structured plain-text format parsed by `parseAiExplanationText`.
 * Any failure returns null so callers can fall back to the dictionary.
 */

export function buildWordPrompt(
  word: string,
  contextSentence: string | undefined,
  entry: DictionaryEntry | null,
): string {
  const meanings = entry
    ? entry.meanings
        .map(
          (m) =>
            `${m.partOfSpeech}: ${m.definitions.map((d) => d.definition).join('; ')}${m.example ? ` (example: "${m.example}")` : ''}`,
        )
        .join('\n')
    : '(no dictionary entry found)'

  const context = contextSentence?.trim()
  return `You are a friendly reading tutor helping someone reading a book.
Explain the word "${word}" clearly and concisely (2-3 sentences max).
${context ? `It appears in this sentence: "${context}"\nExplain the sense it has in that sentence.` : ''}

Dictionary data:
${meanings}

Respond in this format (no markdown, just plain text):
Simple meaning: <one short sentence>
Explanation: <2-3 sentences in a natural, conversational tone>
Example: <one sentence showing the word in context, or "N/A">`
}

/** Parse the structured plain-text response expected from an LLM. */
export function parseAiExplanationText(
  text: string,
  word: string,
  fallbackEntry: DictionaryEntry | null,
): AiDefinition | null {
  let simpleMeaning = ''
  let explanation = ''
  let exampleSentence = ''
  let currentField: 'simple' | 'explanation' | 'example' | null = null

  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    const lower = trimmed.toLowerCase()
    if (lower.startsWith('simple meaning:')) {
      simpleMeaning = trimmed.slice('simple meaning:'.length).trim()
      currentField = 'simple'
    } else if (lower.startsWith('explanation:')) {
      explanation = trimmed.slice('explanation:'.length).trim()
      currentField = 'explanation'
    } else if (lower.startsWith('example:')) {
      exampleSentence = trimmed.slice('example:'.length).trim()
      currentField = 'example'
    } else if (trimmed && currentField) {
      if (currentField === 'simple') simpleMeaning = `${simpleMeaning} ${trimmed}`.trim()
      else if (currentField === 'explanation') explanation = `${explanation} ${trimmed}`.trim()
      else exampleSentence = `${exampleSentence} ${trimmed}`.trim()
    }
  }

  if (!explanation) explanation = text.trim()
  if (!explanation && !simpleMeaning) return null

  const fallbackMeaning = fallbackEntry?.meanings[0]?.definitions[0]?.definition
  const fallbackExample =
    fallbackEntry?.meanings.find((m) => m.example)?.example ??
    fallbackEntry?.meanings.flatMap((m) => m.definitions.map((d) => d.example)).find(Boolean)

  return {
    word,
    explanation: explanation || `The word "${word}" is used in this passage.`,
    simpleMeaning: simpleMeaning || fallbackMeaning || 'No definition available',
    exampleSentence:
      (exampleSentence && exampleSentence.toLowerCase() !== 'n/a' ? exampleSentence : undefined) ??
      fallbackExample,
  }
}

async function fetchGemini(
  prompt: string,
  settings: AiSettings,
): Promise<string | null> {
  const model = settings.model.trim() || 'gemini-2.0-flash'
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.apiKey },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 500 },
      }),
    },
  )
  if (!response.ok) return null
  const data = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[]
  }
  const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim()
  return text || null
}

async function fetchOpenAiCompatible(
  prompt: string,
  settings: AiSettings,
): Promise<string | null> {
  const baseUrl = (settings.baseUrl.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      model: settings.model.trim() || 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 500,
    }),
  })
  if (!response.ok) return null
  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[]
  }
  return data.choices?.[0]?.message?.content?.trim() || null
}

async function fetchAnthropic(prompt: string, settings: AiSettings): Promise<string | null> {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': settings.apiKey,
      'anthropic-version': '2023-06-01',
      // Required for browser calls to the Anthropic API.
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: settings.model.trim() || 'claude-sonnet-4-5',
      max_tokens: 500,
      messages: [{ role: 'user', content: prompt }],
    }),
  })
  if (!response.ok) return null
  const data = (await response.json()) as {
    content?: { type?: string; text?: string }[]
  }
  const text = (data.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('')
    .trim()
  return text || null
}

/** True when the settings contain everything the chosen provider needs. */
export function aiProviderReady(settings: AiSettings): boolean {
  switch (settings.provider) {
    case 'gemini':
    case 'openai':
    case 'anthropic':
      return settings.apiKey.trim().length > 0
    case 'compatible':
      return settings.baseUrl.trim().length > 0
    default:
      return false
  }
}

/**
 * Ask the configured AI provider to explain a word. Returns null when the
 * provider is the plain dictionary, is not configured, or the request fails.
 */
export async function fetchAiExplanation(
  word: string,
  contextSentence: string | undefined,
  entry: DictionaryEntry | null,
  settings: AiSettings,
): Promise<AiDefinition | null> {
  if (settings.provider === 'dictionary' || !aiProviderReady(settings)) return null

  const prompt = buildWordPrompt(word, contextSentence, entry)
  let text: string | null = null
  try {
    switch (settings.provider) {
      case 'gemini':
        text = await fetchGemini(prompt, settings)
        break
      case 'anthropic':
        text = await fetchAnthropic(prompt, settings)
        break
      case 'openai':
      case 'compatible':
        text = await fetchOpenAiCompatible(prompt, settings)
        break
    }
  } catch (err) {
    console.warn(`AI fetch failed (${settings.provider}):`, err)
    return null
  }

  if (!text) {
    console.warn(`AI provider ${settings.provider} returned no usable response`)
    return null
  }
  return parseAiExplanationText(text, word, entry)
}
