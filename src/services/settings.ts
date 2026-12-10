import type { HighlightColor } from '../types'

export type AiProvider = 'dictionary' | 'gemini' | 'openai' | 'anthropic' | 'compatible'

export interface AiSettings {
  provider: AiProvider
  apiKey: string
  model: string
  /** Base URL for 'compatible' (OpenAI-compatible) endpoints, with trailing slash trimmed */
  baseUrl: string
}

export const PROVIDER_DEFAULTS: Record<Exclude<AiProvider, 'dictionary'>, { model: string; baseUrl: string }> = {
  gemini: { model: 'gemini-2.0-flash', baseUrl: '' },
  openai: { model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1' },
  anthropic: { model: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1' },
  compatible: { model: 'gpt-4o-mini', baseUrl: 'http://localhost:11434/v1' },
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'dictionary',
  apiKey: '',
  model: PROVIDER_DEFAULTS.gemini.model,
  baseUrl: '',
}

export type Settings = {
  ai: AiSettings
  defaultHighlightColor: HighlightColor
  zoom: number
}

export const DEFAULT_SETTINGS: Settings = {
  ai: { ...DEFAULT_AI_SETTINGS },
  defaultHighlightColor: 'yellow',
  zoom: 1.4,
}

const SETTINGS_KEY = 'bookreader_settings'

const AI_PROVIDERS: AiProvider[] = ['dictionary', 'gemini', 'openai', 'anthropic', 'compatible']

function readSetting<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeSetting<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Settings persistence is best-effort; ignore quota errors.
  }
}

export function getSettings(): Settings {
  const storedAi = readSetting<Partial<AiSettings>>(SETTINGS_KEY + '_ai', {})
  const provider: AiProvider = AI_PROVIDERS.includes(storedAi.provider as AiProvider)
    ? (storedAi.provider as AiProvider)
    : 'dictionary'
  const defaults = provider === 'dictionary' ? null : PROVIDER_DEFAULTS[provider]
  const ai: AiSettings = {
    provider,
    apiKey: typeof storedAi.apiKey === 'string' ? storedAi.apiKey : '',
    model:
      typeof storedAi.model === 'string' && storedAi.model.trim()
        ? storedAi.model
        : (defaults?.model ?? PROVIDER_DEFAULTS.gemini.model),
    baseUrl:
      typeof storedAi.baseUrl === 'string'
        ? storedAi.baseUrl.replace(/\/+$/, '')
        : (defaults?.baseUrl ?? ''),
  }

  const storedColor = readSetting<string>(SETTINGS_KEY + '_color', 'yellow')
  const defaultHighlightColor: HighlightColor =
    storedColor === 'green' || storedColor === 'blue' || storedColor === 'pink' ? storedColor : 'yellow'

  const storedZoom = readSetting<number>(SETTINGS_KEY + '_zoom', 1.4)
  const zoom = typeof storedZoom === 'number' && storedZoom >= 0.5 && storedZoom <= 3 ? storedZoom : 1.4

  return { ai, defaultHighlightColor, zoom }
}

export function saveSettings(settings: Settings): void {
  writeSetting(SETTINGS_KEY + '_ai', {
    ...settings.ai,
    baseUrl: settings.ai.baseUrl.replace(/\/+$/, ''),
  })
  writeSetting(SETTINGS_KEY + '_color', settings.defaultHighlightColor)
  writeSetting(SETTINGS_KEY + '_zoom', settings.zoom)
}
