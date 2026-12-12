import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function readEvent() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim()
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function readLessons(root) {
  const lessonsPath = path.join(root, 'team', 'lessons.md')
  if (!fs.existsSync(lessonsPath)) return []
  const content = fs.readFileSync(lessonsPath, 'utf8')
  const lines = content.split(/\r?\n/)
  let inActive = false
  const lessons = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (/^##\s+Active Lessons\b/i.test(trimmed)) {
      inActive = true
      continue
    }
    if (inActive && /^##\s+/.test(trimmed)) {
      break
    }
    if (inActive && trimmed.startsWith('- ')) {
      const text = trimmed.slice(2).trim()
      if (text && !/^\(none/i.test(text)) {
        lessons.push(trimmed)
      }
    }
  }
  return lessons.slice(-15)
}

function readActiveHandoff(root) {
  const handoffPath = path.join(root, 'HANDOFF.md')
  if (!fs.existsSync(handoffPath)) return null
  const content = fs.readFileSync(handoffPath, 'utf8').trim()
  if (!content) return null
  const match = content.match(/^goal:\s*(.*)$/im)
  const goal = match ? match[1].trim() : ''
  if (!goal || /^(?:\(none\)|none|idle)$/i.test(goal)) {
    return null
  }
  return content.slice(0, 1500)
}

function main() {
  const event = readEvent()
  const fallbackRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const root = event.workspacePaths?.[0] || event.cwd || fallbackRoot

  const parts = []
  const handoff = readActiveHandoff(root)
  if (handoff) {
    parts.push(`[Active HANDOFF.md]\n${handoff}`)
  }

  const lessons = readLessons(root)
  if (lessons.length > 0) {
    parts.push(`[Newest team/lessons.md constraints]\n${lessons.join('\n')}`)
  }

  if (parts.length === 0) {
    process.stdout.write('{}\n')
    return
  }

  const payload = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: parts.join('\n\n'),
        },
      },
    ],
  }
  process.stdout.write(`${JSON.stringify(payload)}\n`)
}

try {
  main()
} catch {
  process.stdout.write('{}\n')
}
