---
name: swarm-ops
description: >-
  BookReader swarm and orchestrator playbook covering mode selection, model seats,
  BookReader-specific undo gates, convergence/freeze rules, and paste-ready templates
  for /swarm briefs, worker briefs, @verifier rejections, @scribe session close, and
  weekly reviews. Use when planning or running a /swarm, coordinating multiple agents,
  gating risky edits, or reviewing team metrics.
---

# Swarm Ops Playbook — BookReader

## 1. Pick the Right Mode

- **Broad job, splits cleanly into disjoint paths, needs an independent checker** -> `/swarm`
- **Tightly linked edits or everyday single-feature work** -> **Orchestrator** (one chat: Lead plans, Executor edits/tests)
- **One stubborn bug** -> `/boost`

Run the early-start test on every dependency arrow: *"What would break if B started before A finished?"* If nothing, run them in parallel with **one owner per path**.

## 2. Seats & Quota Discipline

| Seat | Model | Role |
|---|---|---|
| **Lead / Coordinator** | Gemini 4 Neon (**High**, not xhigh or Medium) | Plans, splits paths, writes briefs, freezes `ACCEPT`ed work |
| **Workers** | Gemini 4 Hydrogen (or `flash`) | Bounded edits in owned paths + local proof commands |
| **Verifier** | `@verifier` (`pro`, read-only) | Re-runs proof commands, checks `file:line`, outputs `ACCEPT` or `REJECT` |
| **Scribe** | `@scribe` (`flash_lite`, no shell) | Logs max 5 lessons into `team/lessons.md` and updates `HANDOFF.md` |
| **You** | Human | Signs off **NO-UNDO** actions and merges |

**Prefix stability**: Always keep `AGENTS.md` first, `team/lessons.md` second, and the changing task last so prompt prefix caching stays warm.

## 3. BookReader Undo Gates

| Tier | Examples in BookReader | Gate Required |
|---|---|---|
| **One-click undo** (revert commit) | Docs, isolated `*.test.ts`, pure helpers in `src/utils/` | Ships on green `npm run lint`, `npm test`, `npm run build` |
| **Cleanup undo** (multi-file side effects) | `src/App.tsx`, `PdfViewer.tsx`, `TextBookViewer.tsx`, `src/utils/html.ts`, `src/utils/storage.ts`, `public/sw.js`, `public/_headers` | Green proof commands **+ `@verifier` `ACCEPT`** |
| **No undo** (irreversible / user-facing impact) | `git push`, `npm run deploy` / `wrangler deploy`, IndexedDB `DB_VERSION` bumps, `LibraryBackup` format breaks, deleting tests | **Explicit user sign-off required** |

## 4. Convergence & Freeze Rules

- **Freeze on `ACCEPT`**: Once `@verifier` returns `ACCEPT` for a worker, its owned files are read-only; never rerun passing workers when fixing a sibling failure.
- **Max 2 fix rounds per worker**: After 2 `REJECT`s, stop and escalate to Lead/User.
- **Same-`SAW` stop**: If the exact same failure (`SAW`) occurs twice in a row, stop immediately — the missing piece is outside the worker's view.
- **No silent edits to `team/golden-tasks.md`**: Exam tasks are read-only to all workers and `@scribe`.

## 5. Paste-Ready Templates

### Swarm Brief
```text
/swarm <goal>. Read AGENTS.md and team/lessons.md first.
Split with disjoint paths (one owner per path):
- @<worker1> owns <paths>
- @<worker2> owns <paths>
Workers on Gemini 4 Hydrogen. Use @verifier (pro, read-only) to re-run proof commands and cite file:line.
Max 2 fix rounds per worker; escalate immediately if the same SAW error repeats twice.
Done when npm run lint, npm test, and npm run build pass and @verifier posts ACCEPT for every worker.
```

### Worker Brief
```text
You are @<name>. You own: <paths>. You must not touch: <all other paths>.
Task: <one sentence>.
Done when: <proof commands> exit 0 and <observable result>.
Report: files changed, commands run with last 15 lines of output, and cite file:line for every claim (mark unchecked items "not verified").
Blocked for 2 attempts or hit the same error twice: tag @coordinator.
```

### Session Close
```text
/learn
@scribe close the run using LESSON lines from @verifier, failed commands, and my corrections.
Max 5 new lessons in team/lessons.md; update HANDOFF.md; show me the diff.
```

### Weekly Read
```text
Read team/scoreboard.md and team/changelog.md.
In 6 lines: is the team improving (score up, rounds down, cost flat)?
Which seat is weakest and what says so? What should next week's ONE change be?
Numbers only from the files. No adjectives.
```
