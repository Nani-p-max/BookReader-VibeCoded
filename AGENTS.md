# AGENTS.md — BookwormLens (BookReader)

Static, local-first PWA book reader (PDF, EPUB, DOCX) built with React 19, TypeScript, and Vite 8. No backend or user accounts; library data lives in browser IndexedDB (`bookreader`) and preferences/BYOK AI keys live in `localStorage`.

## Proof commands

Run all three after any code or config change:

```bash
npm run lint    # ESLint (TypeScript + React Hooks + React Refresh)
npm test        # Vitest unit suite (src/**/*.test.ts)
npm run build   # Type-check (tsc -b) + production Vite bundle
```

Before releases or dependency updates (requires network):

```bash
npm audit --audit-level=high
```

## Done means

- `npm run lint`, `npm test`, and `npm run build` all exit `0` with no new warnings or errors; paste the last 15 lines of each proof command output.
- Cite `file:line` for every factual code claim; mark anything unchecked as `"not verified"` or `"not measured"`.
- New or modified logic in `src/utils/` or `src/services/` has colocated Vitest coverage (`*.test.ts`).
- `git status` is clean of untracked scratch/temp files and no unintended files were modified.
- For UI, reader, or PWA changes: verified against the relevant path (PDF/EPUB/DOCX rendering, highlight/note persistence, or `public/sw.js` cache versioning) and noted any manual browser checks still needed.

## Ownership

| Area | Paths | Responsibility |
|---|---|---|
| App shell & types | `index.html`, `src/main.tsx`, `src/App.tsx`, `src/types.ts`, `src/index.css` | View routing, global library/highlight/note state, PWA SW registration, shared types |
| Format readers | `src/components/PdfViewer.tsx`, `src/components/TextBookViewer.tsx` | Lazy-loaded PDF (`pdfjs-dist`) and EPUB/DOCX readers, selection, highlights, focus mode |
| UI pages & panels | `src/components/{LandingPage,ShelfPage,DiscoverPage,NotesPanel,HighlightsPanel,DictionaryPopup,HighlightToolbar,SettingsPanel,icons}.tsx` | Shelf, public-domain discovery, notes/highlights sidebars, popups, settings |
| Parsers, storage & utilities | `src/utils/*.ts`, `src/utils/*.test.ts` | IndexedDB (`storage.ts`), EPUB/DOCX/PDF parsing, HTML sanitization (`html.ts`), `TextAnchor`/pagination/rects, zip backups (`backup.ts`), covers & downloads |
| External services & prefs | `src/services/ai.ts`, `src/services/settings.ts` | BYOK AI explanation providers (with dictionary fallback) and `localStorage` settings |
| PWA, security & deploy | `public/{sw.js,_headers,manifest.webmanifest}`, `wrangler.jsonc`, `.github/workflows/ci.yml`, `DEPLOY.md` | Offline app-shell caching, CSP/security headers, Cloudflare static-asset deployment, CI |
| Agent harness & memory | `AGENTS.md`, `HANDOFF.md`, `.agents/**`, `team/**` | Swarm contract, custom agents, lifecycle hooks, memory & learning (`team/golden-tasks.md` is read-only to workers) |

## Never

- **Never** add server secrets or `VITE_*` secret environment variables — the app is a public static bundle and AI keys must remain BYOK in browser `localStorage`.
- **Never** render EPUB or DOCX HTML without passing it through `sanitizeHtmlFragment()` in `src/utils/html.ts`.
- **Never** statically import `PdfViewer`, `TextBookViewer`, `pdfjs-dist`, `mammoth`, or `src/utils/backup.ts` into `src/App.tsx` — keep them lazy/dynamically imported to preserve initial bundle splitting.
- **Never** remove `GlobalWorkerOptions.workerSrc` configuration in `src/utils/pdf-info.ts` or `src/components/PdfViewer.tsx` (fresh-session PDF import runs before `PdfViewer` mounts).
- **Never** add a `/* /index.html 200` rule in a `_redirects` file — Cloudflare Workers Static Assets rejects it as an infinite loop (`wrangler.jsonc` `not_found_handling` owns SPA fallback).
- **Never** break IndexedDB schema compatibility (`DB_NAME = 'bookreader'`, `DB_VERSION = 2` in `src/utils/storage.ts`) or `LibraryBackup` v1 zip structure (`src/utils/backup.ts`) without an upgrade/migration path.
- **Never** change caching logic in `public/sw.js` without bumping `CACHE_NAME` (`bookwormlens-shell-vN`), or add external API hosts without updating `connect-src` in `public/_headers`.
- **Never** push, deploy (`npm run deploy` / `wrangler deploy`), touch `.env*`, delete tests, or loosen assertions to make tests pass — NO-UNDO actions require explicit user sign-off.
- **Never** invent numbers or claim `"looks good"` / `"should pass"` without command output.
- **Never** declare work complete without running the proof commands above and reporting actual results.

## Swarm & Memory

- **Active memory**: Update `HANDOFF.md` before compacting or pausing; `.agents/hooks/session_start.mjs` injects active `HANDOFF.md` and `team/lessons.md` at session start.
- **Stop gate**: `.agents/hooks/no_done_while_red.mjs` re-runs `vitest` when code/config files are dirty and blocks stopping while tests are red (up to 3 attempts).
- **Roles**: Lead plans and writes briefs; workers own disjoint paths; `@verifier` (read-only) checks citations and re-runs proof commands; `@scribe` logs max 5 lessons per run into `team/lessons.md`.
- **Playbook**: Load `.agents/skills/swarm-ops/SKILL.md` for `/swarm` briefs, undo gates, convergence rules, and weekly reviews.
