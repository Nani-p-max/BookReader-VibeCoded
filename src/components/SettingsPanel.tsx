import { useEffect, useState } from 'react'
import type { AiProvider, AiSettings, Settings } from '../services/settings'
import { PROVIDER_DEFAULTS } from '../services/settings'
import { HIGHLIGHT_COLORS } from '../types'
import { formatStorageBytes, getStorageEstimate } from '../utils/storage'
import { CloseIcon, SlidersIcon } from './icons'

interface SettingsPanelProps {
  settings: Settings
  onSave: (settings: Settings) => void
}

const PROVIDER_OPTIONS: { value: AiProvider; label: string; hint: string }[] = [
  {
    value: 'dictionary',
    label: 'Dictionary only (no API key needed)',
    hint: 'Word definitions come from the free Dictionary API. Nothing is sent to an AI provider.',
  },
  {
    value: 'gemini',
    label: 'Google Gemini (requires API key)',
    hint: 'Get a key from Google AI Studio. The selected word and its surrounding sentence are sent to Google for a contextual explanation.',
  },
  {
    value: 'openai',
    label: 'OpenAI (requires API key)',
    hint: 'Uses the OpenAI API (e.g. gpt-4o-mini). The selected word and its surrounding sentence are sent to OpenAI.',
  },
  {
    value: 'anthropic',
    label: 'Anthropic Claude (requires API key)',
    hint: 'Uses the Anthropic API. The selected word and its surrounding sentence are sent to Anthropic.',
  },
  {
    value: 'compatible',
    label: 'OpenAI-compatible / local model',
    hint: 'Any endpoint speaking the OpenAI chat API — Ollama, LM Studio, Groq, Together, etc. The API key is optional for local servers.',
  },
]

export function SettingsPanel({ settings, onSave }: SettingsPanelProps) {
  const [apiKey, setApiKey] = useState(settings.ai.apiKey)
  const [model, setModel] = useState(settings.ai.model)
  const [baseUrl, setBaseUrl] = useState(settings.ai.baseUrl)
  const [provider, setProvider] = useState<AiProvider>(settings.ai.provider)
  const [defaultColor, setDefaultColor] = useState(settings.defaultHighlightColor)
  const [zoom, setZoom] = useState(settings.zoom)
  const [open, setOpen] = useState(false)
  const [storageText, setStorageText] = useState('Checking storage…')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    ;(async () => {
      const estimate = await getStorageEstimate()
      if (cancelled) return
      setStorageText(
        estimate
          ? `${formatStorageBytes(estimate.usageBytes)} used of ~${formatStorageBytes(estimate.quotaBytes)} available on this device.`
          : 'Storage estimate unavailable in this browser.',
      )
    })()
    return () => {
      cancelled = true
    }
  }, [open])

  // Refresh the form from saved settings every time the modal is opened.
  function openSettings() {
    setApiKey(settings.ai.apiKey)
    setModel(settings.ai.model)
    setBaseUrl(settings.ai.baseUrl)
    setProvider(settings.ai.provider)
    setDefaultColor(settings.defaultHighlightColor)
    setZoom(settings.zoom)
    setOpen(true)
  }

  function handleProviderChange(next: AiProvider) {
    setProvider(next)
    if (next !== 'dictionary') {
      const defaults = PROVIDER_DEFAULTS[next]
      setModel(defaults.model)
      setBaseUrl(defaults.baseUrl)
    }
  }

  function handleSave() {
    const fallbackModel =
      provider === 'dictionary' ? PROVIDER_DEFAULTS.gemini.model : PROVIDER_DEFAULTS[provider].model
    const ai: AiSettings = {
      provider,
      apiKey: apiKey.trim(),
      model: model.trim() || fallbackModel,
      baseUrl: baseUrl.trim().replace(/\/+$/, ''),
    }
    onSave({ ai, defaultHighlightColor: defaultColor, zoom })
    setOpen(false)
  }

  const activeProvider = PROVIDER_OPTIONS.find((o) => o.value === provider)
  const needsBaseUrl = provider === 'compatible'

  // Esc closes Settings, matching the dictionary popup and other dialogs.
  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      <button
        type="button"
        className="settings-btn"
        onClick={openSettings}
        aria-label="Settings"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <SlidersIcon />
        <span className="settings-btn-label">Settings</span>
      </button>
      {open && (
        <div className="settings-overlay" onClick={() => setOpen(false)}>
          <div
            className="settings-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="settings-header">
              <h3 id="settings-title">Settings</h3>
              <button type="button" className="settings-close" autoFocus onClick={() => setOpen(false)} aria-label="Close settings">
                <CloseIcon />
              </button>
            </div>
            <div className="settings-body">
              <div className="setting-group">
                <label className="setting-label" htmlFor="ai-provider">Word Definitions</label>
                <select
                  id="ai-provider"
                  className="setting-input"
                  value={provider}
                  onChange={(e) => handleProviderChange(e.target.value as AiProvider)}
                >
                  {PROVIDER_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <p className="setting-hint">{activeProvider?.hint}</p>
              </div>

              {provider !== 'dictionary' && (
                <>
                  {needsBaseUrl && (
                    <div className="setting-group">
                      <label className="setting-label" htmlFor="ai-base-url">Base URL</label>
                      <input
                        id="ai-base-url"
                        type="text"
                        value={baseUrl}
                        onChange={(e) => setBaseUrl(e.target.value)}
                        placeholder="http://localhost:11434/v1"
                        className="setting-input"
                        autoComplete="off"
                      />
                    </div>
                  )}

                  <div className="setting-group">
                    <label className="setting-label" htmlFor="ai-key">
                      API Key{provider === 'compatible' ? ' (optional for local servers)' : ''}
                    </label>
                    <input
                      id="ai-key"
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={provider === 'gemini' ? 'AIza…' : provider === 'anthropic' ? 'sk-ant-…' : 'sk-…'}
                      className="setting-input"
                      autoComplete="off"
                    />
                    <p className="setting-hint">
                      Stored only in this browser's localStorage and sent only to the provider
                      you selected. If the AI is unreachable, BookwormLens falls back to the free
                      dictionary automatically.
                    </p>
                  </div>

                  <div className="setting-group">
                    <label className="setting-label" htmlFor="ai-model">Model</label>
                    <input
                      id="ai-model"
                      type="text"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder={PROVIDER_DEFAULTS[provider].model}
                      className="setting-input"
                    />
                  </div>
                </>
              )}

              <div className="setting-group">
                <span className="setting-label">Default Highlight Color</span>
                <div className="color-picker">
                  {HIGHLIGHT_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={`color-option color-${color} ${defaultColor === color ? 'selected' : ''}`}
                      onClick={() => setDefaultColor(color)}
                      aria-label={`Default highlight color ${color}`}
                      aria-pressed={defaultColor === color}
                      title={`${color}${defaultColor === color ? ' (selected)' : ''}`}
                    />
                  ))}
                </div>
              </div>

              <div className="setting-group">
                <label className="setting-label" htmlFor="default-zoom">
                  Default Zoom: {Math.round(zoom * 100)}%
                </label>
                <input
                  id="default-zoom"
                  type="range"
                  min={0.5}
                  max={3}
                  step={0.1}
                  value={zoom}
                  onChange={(e) => setZoom(parseFloat(e.target.value))}
                  className="setting-slider"
                />
                <p className="setting-hint">Applies to PDF books. EPUB/DOCX use the A− / A+ text size in the reader.</p>
              </div>

              <div className="setting-group">
                <span className="setting-label">Local library storage</span>
                <p className="setting-hint" aria-live="polite">
                  {storageText}
                </p>
                <p className="setting-hint">
                  Books and notes live only in this browser on this domain. Clearing site data
                  deletes your library — use Export library on My Shelf to keep a backup zip.
                </p>
              </div>
            </div>
            <div className="settings-footer">
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={handleSave}>
                Save Settings
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
