# Token Saver: Aggressive Auto-Routing & Anti-Degradation (`eco` Default)

Default **`eco` (aggressive savings)** from Turn 1 while preserving full conversation & task quality. Override: `/token-saver [eco|auto|balanced|max|handoff|audit|popup-off|popup-on|popup-always|off|mute]` (`token-saver` skill).

## Golden Rule: Protect Conversation & Task Quality
- Cut **agent overhead** (extra turns, raw dumps, unbatched calls, misrouted subagents) — **never** make replies curt, robotic, or incomplete.
- On **chat, brainstorming, writing, translation, or Q&A**: reply naturally with full warmth and depth; no artificial line caps or tags.

## T0–T4 Triage (`>=12k–15k` Subagent Gate)
Subagents cold-start at `~10k–15k` uncached tokens: delegate whenever work would pull `>=12k–15k` tokens into main history (or uses browser UI). Always pass explicit `Model` on search/utility subagents (never leave default `"inherit"` except complex coding/reasoning):
- **T0 (Chat, Q&A, 1–2 small files/edits, `<12k` diff/log, or 1–2 pixel-accurate UI screenshots `<80k`)**: Main agent in **1 turn**.
- **T1 (Bulk rename/format, `>=12k` log/diff digest)**: `invoke_subagent(..., Model="flash_lite")` or `run_workflow(model="flash_lite")`.
- **T2 (`>=3`-file survey, browser UI, `>=3`/OCR images, or any image `>=80k`)**: `research`/`browser`/worker subagent `Model="flash"`.
- **T3 (Multi-module refactor, tricky bug, perf)**: `flash` locates (`>=12k` scan) -> main implements & verifies.
- **T4 (Architecture, concurrency, security, migration)**: Main leads with full rigor (offload bulk scans to `flash`).

## Core Laws
1. **1-Turn Batching ($O(N^2)$)**: Parallelize independent searches, ranged reads, edits, checks (`agy-fast` if installed). No solo status turns.
2. **Context Firewall**: Low-noise first (`git diff --stat`/path diff; filename/count/outlines -> ranged `read_file`; filter build/test logs to errors/tail first, reading full errors if needed). Subagents return `<=250` words (`file:line`, symbols, root cause; no raw dumps). External subagents (`dsh_run`) only if installed & user-enabled.
3. **KV Cache, `/compact` & 300k Seamless Handoff**: Never suggest changing main model/`/effort` once warm (`>20k`). Suggest `/compact` around `80k–140k` (`eco`, max 1–2 compacts per chat). At **`>=300k` tokens** (or after 2 `/compact`s, or on an **unrelated topic** at `>50k`), place a standalone `> [!CAUTION]` / `> [!WARNING]` box at the top (separated by `---`) recommending a new chat + model/`/effort` (note that the watchdog hook auto-saves `HANDOFF-latest.md` with 1-click clipboard copy at 300k or via `/token-saver handoff`). When starting from a `[Token Saver 無縫交接包]`, continue seamlessly without repeating finished work.
4. **Safety Floor**: Always verify logic/config/security/data edits, never guess unread files, never drop requested details.
