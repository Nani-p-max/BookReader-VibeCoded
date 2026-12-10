import { describe, expect, it } from 'vitest'
import { generateAiExplanation, parseAiExplanationText } from './dictionary'
import type { DictionaryEntry } from '../types'

const entry: DictionaryEntry = {
  word: 'serene',
  meanings: [
    {
      partOfSpeech: 'adjective',
      definitions: [{ definition: 'calm and untroubled', example: 'a serene lake at dawn' }],
      example: 'a serene lake at dawn',
    },
  ],
}

describe('generateAiExplanation', () => {
  it('builds an explanation from dictionary data', () => {
    const result = generateAiExplanation(entry)
    expect(result.word).toBe('serene')
    expect(result.simpleMeaning).toBe('calm and untroubled')
    expect(result.explanation).toContain('adjective')
    expect(result.exampleSentence).toBe('a serene lake at dawn')
  })
})

describe('parseAiExplanationText', () => {
  it('parses the structured LLM response format', () => {
    const text = [
      'Simple meaning: Peacefully calm.',
      'Explanation: It describes a quiet, untroubled state, like still water at dawn.',
      'Example: The serene garden was empty at dawn.',
    ].join('\n')
    const result = parseAiExplanationText(text, 'serene', entry)
    expect(result?.simpleMeaning).toBe('Peacefully calm.')
    expect(result?.explanation).toContain('still water')
    expect(result?.exampleSentence).toBe('The serene garden was empty at dawn.')
  })

  it('treats an "N/A" example as absent and falls back to the dictionary example', () => {
    const text = 'Simple meaning: Calm.\nExplanation: Very calm.\nExample: N/A'
    const result = parseAiExplanationText(text, 'serene', entry)
    expect(result?.exampleSentence).toBe('a serene lake at dawn')
  })

  it('falls back to the full text as the explanation when unstructured', () => {
    const result = parseAiExplanationText('Just a plain explanation.', 'serene', entry)
    expect(result?.explanation).toBe('Just a plain explanation.')
  })

  it('returns null for an empty response without a dictionary entry', () => {
    expect(parseAiExplanationText('', 'unknown', null)).toBeNull()
  })
})
