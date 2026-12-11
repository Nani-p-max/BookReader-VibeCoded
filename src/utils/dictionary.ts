import type { AiDefinition, DictionaryEntry } from '../types'
import type { AiSettings } from '../services/settings'
import { fetchAiExplanation } from '../services/ai'
import { firstWordOf } from './text'

export { parseAiExplanationText } from '../services/ai'

interface ApiMeaning {
  partOfSpeech: string
  definitions: { definition: string; example?: string }[]
}

interface ApiResponse {
  word: string
  phonetic?: string
  meanings: ApiMeaning[]
}

const CACHE_KEY = 'bookreader_dict_cache_v1'
const CACHE_LIMIT = 200

let memoryCache: Map<string, DictionaryEntry> | null = null

function getCache(): Map<string, DictionaryEntry> {
  if (memoryCache) return memoryCache
  const map = new Map<string, DictionaryEntry>()
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, DictionaryEntry>
      for (const [k, v] of Object.entries(parsed)) map.set(k, v)
    }
  } catch {
    // Ignore corrupt cache.
  }
  memoryCache = map
  return map
}

function writeToCache(word: string, entry: DictionaryEntry): void {
  try {
    const cache = getCache()
    cache.delete(word)
    cache.set(word, entry)
    while (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(cache)))
  } catch {
    // Cache is best-effort.
  }
}

export async function lookupWord(word: string): Promise<DictionaryEntry | null> {
  const cleaned = firstWordOf(word).toLowerCase()
  if (!cleaned) return null

  const cache = getCache()
  const cached = cache.get(cleaned)
  if (cached) {
    // Refresh LRU position.
    cache.delete(cleaned)
    cache.set(cleaned, cached)
    return cached
  }

  try {
    const response = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleaned)}`,
      { signal: AbortSignal.timeout(10_000) },
    )
    if (!response.ok) return null

    const data = (await response.json()) as ApiResponse[]
    const entry = data[0]
    if (!entry) return null

    const result: DictionaryEntry = {
      word: entry.word,
      phonetic: entry.phonetic,
      meanings: entry.meanings.slice(0, 3).map((meaning) => {
        const example = meaning.definitions.find((d) => d.example)?.example
        return {
          partOfSpeech: meaning.partOfSpeech,
          definitions: meaning.definitions.slice(0, 2).map((d) => ({
            definition: d.definition,
            example: d.example,
          })),
          ...(example ? { example } : {}),
        }
      }),
    }
    writeToCache(cleaned, result)
    return result
  } catch {
    return null
  }
}

export function generateAiExplanation(entry: DictionaryEntry): AiDefinition {
  const parts: string[] = []

  for (const meaning of entry.meanings) {
    const defs = meaning.definitions
    if (defs.length === 0) continue
    parts.push(
      `${meaning.partOfSpeech}: ${defs.map((d) => d.definition).join('; ')}${meaning.example ? ` (e.g., "${meaning.example}")` : ''}`,
    )
  }

  const explanation =
    parts.length > 0
      ? `The word "${entry.word}" ${parts.join('. ')}.`
      : `The word "${entry.word}" is recognized but has limited dictionary entries.`

  const simpleMeaning =
    entry.meanings[0]?.definitions[0]?.definition ?? 'No definition available'
  const exampleSentence =
    entry.meanings.find((m) => m.example)?.example ??
    entry.meanings.flatMap((m) => m.definitions.map((d) => d.example)).find(Boolean)

  return {
    word: entry.word,
    explanation,
    simpleMeaning: simpleMeaning || 'No definition available',
    exampleSentence: exampleSentence ?? undefined,
  }
}

/**
 * Looks up a word: tries the configured AI provider first (with sentence
 * context), and always falls back to the free dictionary explanation.
 */
export async function lookupWordWithAi(
  word: string,
  contextSentence: string | undefined,
  aiSettings?: AiSettings,
): Promise<AiDefinition | null> {
  const cleaned = firstWordOf(word).toLowerCase()
  if (!cleaned) return null

  const entry = await lookupWord(cleaned)

  if (aiSettings && aiSettings.provider !== 'dictionary') {
    const aiResult = await fetchAiExplanation(cleaned, contextSentence, entry, aiSettings)
    if (aiResult) return aiResult
  }

  if (!entry) return null
  return generateAiExplanation(entry)
}
