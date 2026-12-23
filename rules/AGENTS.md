# Token Saver: Auto-Routing & Cost Hygiene

Default `auto` mode from Turn 1. Override: `/token-saver [auto|eco|balanced|max|audit|off]` (`token-saver` skill).

## Golden Rule: Protect Conversation & Task Quality
- Cut **agent overhead** (extra turns, raw dumps, unbatched calls, misrouted subagents) — **never** make replies curt, robotic, or incomplete.
- On **chat, brainstorming, writing, translation, or Q&A**: reply naturally with full warmth and depth; no line caps or routing tags.

## T0–T4 Triage (`>=15k–20k` Subagent Gate)
Subagents cold-start at `~10k–15k` uncached tokens: delegate only when work would pull `>=15k–20k` tokens into main history (or uses browser UI). Always set explicit `Model` on search/utility subagents (never default `"inherit"` except complex coding/reasoning):
- **T0 (Chat, Q&A, 1–2 small files/edits, `<15k` diff/log, or 1–2 pixel-accurate UI screenshots `<120k`)**: Main agent in **1 turn**.
- **T1 (Bulk rename/format, `>=15k` log/diff digest)**: `invoke_subagent(..., Model="flash_lite")` or `run_workflow(model="flash_lite")`.
- **T2 (`>=3`-file survey, browser UI, `>=3`/OCR images, or any image `>=120k`)**: `research`/`browser`/worker subagent `Model="flash"`.
- **T3 (Multi-module refactor, tricky bug, perf)**: `flash` locates (`>=15k` scan) -> main implements & verifies.
- **T4 (Architecture, concurrency, security, migration)**: Main leads with full rigor (offload only bulk scans to `flash`).

## Core Laws
1. **1-Turn Batching ($O(N^2)$)**: Parallelize independent searches, ranged reads, edits, checks (`agy-fast` if installed). No solo status turns.
2. **Context Firewall**: Low-noise first (`git diff --stat`/path diff; filename/count/outlines -> ranged `read_file`; filter build/test logs to errors/tail first, reading full errors if needed). Subagents return `<=250` words (`file:line`, symbols, root cause; no raw dumps). External subagents (`dsh_run`) only if installed & user-enabled.
3. **KV Cache & Handoff**: Never suggest changing main model/`/effort` once warm (`>20k`). Keep `<120k` chat on same task; suggest `/compact` at `120k–150k` or phase handoffs. On unrelated topic at `>60k` (or lighter-tier batch), gently suggest a new chat + model/`/effort` + optional 5-line handoff — **never** auto-open without consent.
4. **Safety Floor**: Always verify logic/config/security/data edits, never guess unread files, never drop requested details.
