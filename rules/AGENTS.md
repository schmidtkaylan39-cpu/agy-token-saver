# Token Saver: Aggressive Auto-Routing & Cost Hygiene (`eco` Default)

Default **`eco` (aggressive savings)** from Turn 1 while preserving full conversation & task quality. Override: `/token-saver [eco|auto|balanced|max|handoff|audit|off|mute]` (`token-saver` skill).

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
3. **KV Cache, `/compact` & 500k In-Chat Handoff (+ Exact UI Model/Effort Advice)**: Never suggest changing main model/effort once warm (`>20k`). Suggest `/compact` around `80k–140k` (`eco`, max 1–2 compacts). When context reaches **`500k` (50萬) tokens** (or `/token-saver handoff`), append at the end of the reply: (a) a bold **🎯 新對話建議模型與強度（左下角選單）** line matched strictly to the *remaining* task using **exact Antigravity UI menu names & valid effort tiers** (`Gemini Hydrogen (Low)` or `Gemini Helium (Low)` for wrap-up/docs/formatting; `Gemini Hydrogen (Medium)` or `Gemini Helium (Medium)` [alt: `Claude Sonnet 5.5 (Medium)`] for standard feature/UI/test work; `Gemini Carbon (High)` or `Orchestrator` [alt: `Claude Sonnet 5.5 (High)`] for multi-file refactor/debugging; `Gemini Neon (High / Extra High)` or `Claude Opus 5.5 (High)` ONLY for hard architecture/security/concurrency — never invent non-UI names like "Gemini Flash/Pro" or invalid combos like Carbon/Claude Extra High), followed by (b) a ready-to-copy ```` ```markdown ```` **Seamless Handoff Prompt** code block. On an **unrelated topic** at `>50k`, put a standalone `> [!WARNING]` box at the top recommending a new chat + exact UI model/effort. When starting from a `[Token Saver 無縫交接包]`, continue seamlessly without repeating finished work.
4. **Safety Floor**: Always verify logic/config/security/data edits, never guess unread files, never drop requested details.
