import { describe, expect, it } from 'vitest'
import { aiProviderReady } from './ai'
import { DEFAULT_AI_SETTINGS, type AiSettings } from './settings'

function settings(partial: Partial<AiSettings>): AiSettings {
  return { ...DEFAULT_AI_SETTINGS, ...partial }
}

describe('aiProviderReady', () => {
  it('dictionary never needs a provider', () => {
    expect(aiProviderReady(settings({ provider: 'dictionary' }))).toBe(false)
  })

  it('key-based providers require a non-empty key', () => {
    expect(aiProviderReady(settings({ provider: 'gemini', apiKey: '' }))).toBe(false)
    expect(aiProviderReady(settings({ provider: 'gemini', apiKey: 'AIza...' }))).toBe(true)
    expect(aiProviderReady(settings({ provider: 'openai', apiKey: 'sk-...' }))).toBe(true)
    expect(aiProviderReady(settings({ provider: 'anthropic', apiKey: '  ' }))).toBe(false)
  })

  it('compatible endpoints require a base URL but not a key', () => {
    expect(aiProviderReady(settings({ provider: 'compatible', baseUrl: '' }))).toBe(false)
    expect(
      aiProviderReady(settings({ provider: 'compatible', baseUrl: 'http://localhost:11434/v1' })),
    ).toBe(true)
  })
})
