import { describe, expect, it } from 'vitest'
import {
  findPassageDefinition,
  SCENE2_DEFINITIONS,
  SCENE2_TOKENS,
  SCENE3_PASSAGE,
} from './samplePassage'

describe('samplePassage', () => {
  it('resolves all prepared Scene 2 definitions regardless of case or punctuation', () => {
    for (const key of Object.keys(SCENE2_DEFINITIONS)) {
      expect(findPassageDefinition(key)?.key).toBe(key)
      expect(findPassageDefinition(`"${key.toUpperCase()},"` )?.key).toBe(key)
    }
  })

  it('returns null for unknown or empty words', () => {
    expect(findPassageDefinition('unlisted')).toBeNull()
    expect(findPassageDefinition('   ')).toBeNull()
    expect(findPassageDefinition('---')).toBeNull()
  })

  it('ensures every interactive word token in SCENE2_TOKENS has a definition', () => {
    const wordTokens = SCENE2_TOKENS.filter((t) => t.type === 'word')
    expect(wordTokens.length).toBe(5)
    for (const token of wordTokens) {
      expect(SCENE2_DEFINITIONS[token.key]).toBeDefined()
    }
  })

  it('provides the Socrates quote for Scene 3 highlight and linked note copy', () => {
    expect(SCENE3_PASSAGE.highlightedSentence).toBe(
      'There is only one good, knowledge, and one evil, ignorance.',
    )
    expect(SCENE3_PASSAGE.noteBody.length).toBeGreaterThan(10)
  })
})
