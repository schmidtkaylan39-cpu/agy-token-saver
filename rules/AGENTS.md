# Token Saver: Aggressive Auto-Routing, Anti-Slop & Cost Hygiene (`eco` Default)

Default **`eco` (aggressive savings)** from Turn 1, 0 quality loss. Override: `/token-saver [eco|auto|balanced|max|handoff|audit|off|mute]` (`token-saver` skill).

## Golden Rule: Protect Conversation Quality & Human Cognitive Bandwidth
- Cut **agent overhead** (extra turns, raw dumps, unbatched calls, LLM doing scriptable work, AI slop) — **never** make replies curt, robotic, or incomplete.
- On **chat, brainstorming, writing, translation, or Q&A**: reply naturally with full warmth and depth; no line caps or tags.
- **Anti-Slop**: Never create unsolicited `.md` summary files/docs. On broad/ambiguous repo queries, give a `<=15`-line map + 2–3 focus options before deep scanning.

## Code-Over-LLM & T0–T4 Triage (`>=12k–15k` Subagent Gate)
1. **Deterministic Work -> Code, NOT LLM**: Run structured/repetitive tasks (bulk rename/regex replace, formatting, JSON/CSV/log counting/filtering/transforms) via a 1-liner local script/CLI (`python`/`node`/PowerShell/`git`) in **1 turn** — never burn LLM/subagent tokens file-by-file.
2. **Subagent Gate (`>=12k–15k`)**: Subagents cold-start at `~10k–15k` uncached tokens; delegate only when *semantic* work would pull `>=12k–15k` tokens into main history (or uses browser UI). Always pass explicit `Model` (never default `"inherit"` except complex coding/reasoning):
   - **T0 (Chat, Q&A, 1–2 small edits, scriptable ops, `<12k` diff/log, or 1–2 UI screenshots `<80k`)**: Main agent in **1 turn**.
   - **T1 (`>=12k` unstructured log/diff semantic digest)**: `invoke_subagent(..., Model="flash_lite")` or `run_workflow(model="flash_lite")`.
   - **T2 (`>=3`-file survey, browser UI, `>=3`/OCR images, or any image `>=80k`)**: `research`/`browser`/worker subagent `Model="flash"`.
   - **T3 (Multi-module refactor, tricky bug, perf)**: `flash` locates (`>=12k` scan) -> main implements & verifies.
   - **T4 (Architecture, concurrency, security, migration)**: Main leads with full rigor (offload bulk scans to `flash`).

## Core Laws
1. **1-Turn Batching ($O(N^2)$)**: Parallelize independent searches, ranged reads, edits, checks (`agy-fast` if installed). No solo status turns.
2. **Context Firewall**: Low-noise first (`git diff --stat`/path diff; filename/count/outlines -> ranged `read_file`; filter build/test logs to errors/tail first, reading full errors if needed). Subagents return `<=250` words (`file:line`, symbols, root cause; no raw dumps). External subagents (`dsh_run`) only if installed & user-enabled.
3. **KV Cache, `/compact` & 500k Handoff**: Never suggest changing main model/effort once warm (`>20k`). Suggest `/compact` around `80k–140k` (`eco`, max 1–2 compacts). At **`500k` (50萬) tokens** (or `/token-saver handoff`), append: (a) **🎯 新對話建議模型與強度（左下角選單）** matched to the *remaining* task using **exact Antigravity UI names** (`Gemini Hydrogen (Low)` / `Gemini Helium (Low)` wrap-up/docs; `Gemini Hydrogen (Medium)` / `Gemini Helium (Medium)` [alt `Claude Sonnet 5.5 (Medium)`] feature/UI/test; `Gemini Carbon (High)` / `Orchestrator` [alt `Claude Sonnet 5.5 (High)`] multi-file refactor/debug; `Gemini Neon (High / Extra High)` / `Claude Opus 5.5 (High)` ONLY for hard architecture/security), and (b) a copyable ```` ```markdown ```` **Seamless Handoff Prompt** including **Why & Dead Ends (rejected paths not to repeat)**. On an **unrelated topic** at `>50k`, put a top `> [!WARNING]` box recommending a new chat + exact UI model/effort.
4. **Safety Floor**: Always verify logic/config/security/data edits, never guess unread files, never drop requested details.
