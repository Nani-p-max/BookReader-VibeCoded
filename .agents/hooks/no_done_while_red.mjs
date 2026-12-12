import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CODE_OR_CONFIG_RE =
  /^(src\/|public\/|index\.html$|package\.json$|package-lock\.json$|vite\.config\.ts$|tsconfig.*\.json$|eslint\.config\.js$)/

function stop() {
  process.stdout.write(`${JSON.stringify({ decision: 'stop' })}\n`)
}

function readEvent() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim()
    return raw ? JSON.parse(raw) : {}
  } catch {
    return null
  }
}

function parsePorcelainPaths(output) {
  const paths = []
  for (const rawLine of output.split(/\r?\n/)) {
    if (rawLine.length < 4) continue
    let entry = rawLine.slice(3).trim()
    const arrowIdx = entry.indexOf(' -> ')
    if (arrowIdx !== -1) {
      entry = entry.slice(arrowIdx + 4).trim()
    }
    if (entry.startsWith('"') && entry.endsWith('"')) {
      entry = entry.slice(1, -1)
    }
    if (entry) {
      paths.push(entry.replace(/\\/g, '/'))
    }
  }
  return paths
}

function main() {
  const event = readEvent()
  if (!event) {
    stop()
    return
  }

  if (
    typeof event.terminationReason === 'string' &&
    event.terminationReason.length > 0 &&
    event.terminationReason !== 'NO_TOOL_CALL'
  ) {
    stop()
    return
  }

  if ((event.executionNum ?? 0) >= 3) {
    stop()
    return
  }

  const fallbackRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const root = event.workspacePaths?.[0] || event.cwd || fallbackRoot

  const gitRes = spawnSync('git', ['status', '--porcelain', '-uall'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 10000,
  })
  if (gitRes.status !== 0 || !gitRes.stdout.trim()) {
    stop()
    return
  }

  const changedPaths = parsePorcelainPaths(gitRes.stdout)
  if (!changedPaths.some((p) => CODE_OR_CONFIG_RE.test(p))) {
    stop()
    return
  }

  const vitestEntry = path.join(root, 'node_modules', 'vitest', 'vitest.mjs')
  const testRes = fs.existsSync(vitestEntry)
    ? spawnSync(process.execPath, [vitestEntry, 'run'], {
        cwd: root,
        encoding: 'utf8',
        timeout: 150000,
      })
    : spawnSync('npm', ['test'], {
        cwd: root,
        encoding: 'utf8',
        shell: true,
        timeout: 150000,
      })

  if (testRes.status === 0) {
    stop()
    return
  }

  const combined = `${testRes.stdout ?? ''}\n${testRes.stderr ?? ''}`.trim()
  const tail = combined.slice(-1500)
  const codeLabel = testRes.status === null ? (testRes.signal ?? 'error') : testRes.status
  process.stdout.write(
    `${JSON.stringify({
      decision: 'continue',
      reason: `Tests are red (exit ${codeLabel}). Fix the root cause. Never loosen or delete assertions.\n\n${tail}`,
    })}\n`,
  )
}

try {
  main()
} catch {
  stop()
}
