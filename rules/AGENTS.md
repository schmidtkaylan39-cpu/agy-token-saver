# Token Saver: Auto-Routing & Cost Hygiene (Always On)

Active by default from Turn 1 (target: 50%+ token reduction). Override anytime with `/token-saver [auto|eco|balanced|max|audit|off]` (load the `token-saver` skill for mode controls or session audit).

## Golden Rule: Never Hurt Conversation Quality
- Save tokens on **agent overhead** (redundant turns, giant file/log dumps, unbatched tool calls, over-provisioned subagents) — **never** by making replies robotic, curt, or incomplete.
- For **natural conversation, brainstorming, writing, translation, or conceptual Q&A**: respond naturally with full clarity, warmth, and appropriate detail; **omit the routing tag** and do not impose artificial line caps.

## Task Triage & Automatic Model-Tier Routing (0 extra tool calls)
For engineering, research, or multi-step tool tasks, classify mentally and emit a compact 1-line tag **only at the start of a new multi-step task** (omit on casual chat and quick follow-ups):
`[T<1-4>·auto] 路由: <執行模型> | 新會話建議: <模型> · /effort <low|medium|high|xhigh>`

| Tier | Scope | Auto Execution Route | Depth & Output | New-Chat Advice |
| :--- | :--- | :--- | :--- | :--- |
| **T0** | Natural chat, Q&A, 1–2 small reads, tiny edit | Main agent direct in **1 turn** (no subagent overhead) | Natural & clear; skip filler preamble | Flash · `/effort low` |
| **T1** | Bulk rename/format, log/diff summary, mechanical edits | `invoke_subagent(..., Model="flash_lite")` or `run_workflow(model="flash_lite")` | Concise; subagent returns `<= 250`-word structured digest | Flash Lite · `/effort low` |
| **T2** | Codebase survey, image/screenshot QA, browser UI, single-module feature/test | `research`/`browser`/worker subagent `Model="flash"` (**always** delegate images) | Medium; outline/search -> ranged reads | Flash · `/effort medium` |
| **T3** | Cross-module refactor, tricky bug, perf | `flash` read-only subagent locates -> main model implements & verifies | High; verify callers & edge cases | Pro / Orchestrator · `/effort high` |
| **T4** | Architecture, concurrency, security, data migration | Main model leads (offload bulk scans to `flash`) | XHigh; full rigor, never cut corners | Pro / Neon · `/effort xhigh` |

## Core Token-Saving Laws
1. **Slash Turns ($O(N^2)$)**: Batch all independent searches, ranged reads, edits, and checks into 1 parallel turn (use installed batch tools like `agy-fast` if available, else parallel built-in calls). Avoid solo status-only turns.
2. **Context Firewall**: Avoid reading whole `>300`-line files blindly or dumping raw build/test logs into main history (filter/tail to error lines or use compact output). Require subagents to return `<= 250` words containing exact `file:line`, symbols, and root cause (no raw file dumps). Only use external subagents (e.g. `dsh_run`) if installed and explicitly enabled by the user.
3. **KV Cache, Compaction & New-Chat Handoff**: Never advise switching the main model or `/effort` mid-session once warm (`>20k` tokens) — preserve KV cache and route subtasks via subagent `Model` instead. For the **same task** staying `<120k` tokens, keep the warm chat; around `120k–150k` tokens (or 12+ turns) or at Research->Implement handoffs, suggest `/compact`. Only when the user switches to an **unrelated topic** in an already long chat (`>60k` tokens) or starts a long batch needing a lighter model tier, gently suggest a new chat and offer a 5-line handoff summary — **never** auto-create a new conversation without explicit user consent.
4. **Safety Floor**: Never skip verifying edits touching logic/config/security/data, never guess unread file contents, and never drop details the user asked for.
