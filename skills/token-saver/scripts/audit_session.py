#!/usr/bin/env python3
"""Audit local Antigravity transcript.jsonl files for token waste & routing opportunities.

Zero external dependencies (Python 3.8+ standard library only).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections import Counter
from pathlib import Path
from typing import Any

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
HEAVY_MODEL_HINTS = ("neon", "carbon-high", "opus", "orchestrator", "xhigh", "pro", "ultra")
LIGHT_MODEL_HINTS = ("hydrogen", "helium-low", "helium-medium", "flash-lite", "flash_lite", "lite", "mini", "haiku")


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def find_brain_dirs() -> list[Path]:
    home = Path.home()
    candidates = [
        home / ".gemini" / "antigravity" / "brain",
        home / ".gemini" / "antigravity-cli" / "brain",
        home / ".gemini" / "antigravity-ide" / "brain",
    ]
    return [p for p in candidates if p.is_dir()]


def _has_user_input(path: Path) -> bool:
    """Fast scan: true for real user conversations, false for background subagent logs."""
    try:
        with path.open("r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                if '"USER_INPUT"' in line:
                    return True
    except OSError:
        return False
    return False


def _quick_sum_subagent_tokens(path: Path) -> dict[str, int]:
    inp = 0
    cache = 0
    out = 0
    try:
        with path.open("r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                if '"PLANNER_RESPONSE"' not in line:
                    continue
                try:
                    step = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if step.get("type") == "PLANNER_RESPONSE":
                    inp += int(step.get("input_tokens") or 0)
                    cache += int(step.get("cache_read_tokens") or 0)
                    out += int(step.get("output_tokens") or 0)
    except OSError:
        pass
    return {"uncached_input": inp, "cache_read": cache, "total_input": inp + cache, "output": out}


def discover_transcripts(
    limit: int, include_subagents: bool = False
) -> tuple[list[Path], int, dict[str, int]]:
    found: list[tuple[float, Path]] = []
    for brain in find_brain_dirs():
        try:
            for entry in brain.iterdir():
                if not entry.is_dir():
                    continue
                tpath = entry / ".system_generated" / "logs" / "transcript.jsonl"
                if tpath.is_file():
                    try:
                        found.append((tpath.stat().st_mtime, tpath))
                    except OSError:
                        pass
        except OSError:
            pass
    found.sort(key=lambda item: item[0], reverse=True)
    zero_sub_Ledger = {"count": 0, "uncached_input": 0, "cache_read": 0, "total_input": 0, "output": 0}
    if include_subagents:
        return [p for _, p in found[:limit]], 0, zero_sub_Ledger

    selected: list[Path] = []
    skipped_subagent_paths: list[Path] = []
    for _, tpath in found:
        if _has_user_input(tpath):
            selected.append(tpath)
            if len(selected) >= limit:
                break
        else:
            skipped_subagent_paths.append(tpath)

    sub_ledger = dict(zero_sub_Ledger)
    sub_ledger["count"] = len(skipped_subagent_paths)
    for sp in skipped_subagent_paths:
        st = _quick_sum_subagent_tokens(sp)
        sub_ledger["uncached_input"] += st["uncached_input"]
        sub_ledger["cache_read"] += st["cache_read"]
        sub_ledger["total_input"] += st["total_input"]
        sub_ledger["output"] += st["output"]

    return selected, len(skipped_subagent_paths), sub_ledger


def _parse_arg_value(raw: Any) -> Any:
    if isinstance(raw, str):
        stripped = raw.strip()
        if (stripped.startswith('"') and stripped.endswith('"')) or (
            stripped.startswith("{") and stripped.endswith("}")
        ) or (stripped.startswith("[") and stripped.endswith("]")):
            try:
                return json.loads(stripped)
            except Exception:
                return raw
    return raw


def _is_heavy_model(model: str) -> bool:
    m = model.lower()
    if any(h in m for h in LIGHT_MODEL_HINTS):
        return False
    return any(h in m for h in HEAVY_MODEL_HINTS)


def audit_transcript(path: Path) -> dict[str, Any]:
    turns = 0
    user_turns = 0
    total_uncached_input = 0
    total_cache_read = 0
    warm_total_prompt = 0
    warm_cache_read = 0
    total_output = 0
    peak_context = 0

    models_seen: list[str] = []
    model_switches: list[dict[str, Any]] = []
    last_model: str | None = None

    tool_turns = 0
    total_tool_calls = 0
    single_tool_turns = 0
    overprovisioned_turns = 0
    heavy_tool_outputs = 0
    image_reads: list[str] = []
    read_signatures: Counter[tuple[str, Any, Any]] = Counter()
    subagent_models: Counter[str] = Counter()
    dsh_calls = 0
    workflow_calls = 0
    mechanical_file_edit_turns = 0
    script_command_turns = 0

    with path.open("r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                step = json.loads(line)
            except json.JSONDecodeError:
                continue

            stype = step.get("type", "")
            if stype == "USER_INPUT":
                user_turns += 1
                continue

            if stype == "GENERIC":
                content = step.get("content") or ""
                truncated = bool(step.get("truncated_fields"))
                if truncated or len(content) >= 8000:
                    heavy_tool_outputs += 1
                continue

            if stype != "PLANNER_RESPONSE":
                continue

            turns += 1
            model = str(step.get("model") or "unknown")
            # Antigravity transcript.jsonl stores uncached/fresh input in input_tokens
            # and cached prefix tokens in cache_read_tokens; total turn prompt = sum of both.
            uncached_inp = int(step.get("input_tokens") or 0)
            cache = int(step.get("cache_read_tokens") or 0)
            turn_prompt = uncached_inp + cache
            out = int(step.get("output_tokens") or 0)

            total_uncached_input += uncached_inp
            total_cache_read += cache
            total_output += out
            if turn_prompt > peak_context:
                peak_context = turn_prompt

            if turns > 1:
                warm_total_prompt += turn_prompt
                warm_cache_read += cache

            if not models_seen or models_seen[-1] != model:
                models_seen.append(model)

            if last_model is not None and model != last_model:
                model_switches.append(
                    {
                        "step": step.get("step_index"),
                        "from": last_model,
                        "to": model,
                        "uncached_input_tokens": uncached_inp,
                        "cache_read_tokens": cache,
                    }
                )
            last_model = model

            tcalls = step.get("tool_calls") or []
            if tcalls:
                tool_turns += 1
                total_tool_calls += len(tcalls)
                if len(tcalls) == 1:
                    single_tool_turns += 1

            # Flag trivial turns (0-1 tool calls, tiny output) on heavy models
            if _is_heavy_model(model) and len(tcalls) <= 1 and out <= 500:
                overprovisioned_turns += 1

            turn_has_file_edit = False
            turn_has_script_cmd = False
            for tc in tcalls:
                name = str(tc.get("name") or "")
                args = tc.get("args") or {}
                if name == "read_file":
                    fpath = str(_parse_arg_value(args.get("Path") or ""))
                    sline = _parse_arg_value(args.get("StartLine"))
                    eline = _parse_arg_value(args.get("EndLine"))
                    if fpath:
                        read_signatures[(fpath, sline, eline)] += 1
                        if Path(fpath).suffix.lower() in IMAGE_EXTS:
                            image_reads.append(Path(fpath).name)
                elif name in ("edit_file", "write_file"):
                    turn_has_file_edit = True
                elif "run_command" in name or "run_checks" in name:
                    turn_has_script_cmd = True
                elif name == "invoke_subagent":
                    sm = str(_parse_arg_value(args.get("Model")) or "inherit")
                    subagent_models[sm] += 1
                elif name == "run_workflow":
                    workflow_calls += 1
                elif "dsh_run" in name:
                    dsh_calls += 1
            if turn_has_script_cmd:
                script_command_turns += 1
            if turn_has_file_edit and not turn_has_script_cmd and len(tcalls) <= 2:
                mechanical_file_edit_turns += 1

    dup_reads = {
        f"{Path(k[0]).name} ({k[1] or 1}-{k[2] or 'EOF'})": v
        for k, v in read_signatures.items()
        if v > 1
    }
    duplicate_read_count = sum(v - 1 for v in read_signatures.values() if v > 1)
    total_prompt_tokens = total_uncached_input + total_cache_read
    avg_context_tokens = round(total_prompt_tokens / turns) if turns > 0 else 0
    total_tokens = total_prompt_tokens + total_output
    output_share_pct = (total_output / total_tokens * 100.0) if total_tokens > 0 else 0.0
    cache_bust_switches = [sw for sw in model_switches if sw["cache_read_tokens"] == 0]
    cache_bust_uncached_tokens = sum(sw["uncached_input_tokens"] for sw in cache_bust_switches)
    warm_cache_hit_pct = (warm_cache_read / warm_total_prompt * 100.0) if warm_total_prompt > 0 else 0.0
    avg_tools_per_turn = (total_tool_calls / tool_turns) if tool_turns > 0 else 0.0

    # Rough heuristic direction indicator (NOT a measured benchmark; capped at 75%)
    est_saving_pct = 0
    issues: list[str] = []
    if model_switches:
        cache_drops = sum(1 for sw in model_switches if sw["cache_read_tokens"] == 0)
        issues.append(
            f"會話中途切換主模型 {len(model_switches)} 次（其中 {cache_drops} 次 KV Cache 歸零），請避免溫熱會話換模型。"
        )
        est_saving_pct += min(25, 12 * len(model_switches))
    if user_turns > 0 and single_tool_turns >= 3 and avg_tools_per_turn < 1.8:
        issues.append(
            f"單工具串行輪次偏高（{single_tool_turns}/{tool_turns} 輪，平均 {avg_tools_per_turn:.2f} 工具/輪），合併並行可大幅砍 O(N^2) 輸入。"
        )
        est_saving_pct += 20
    if dup_reads:
        issues.append(f"重複讀取相同檔案區間 {len(dup_reads)} 處，請避免重複 read_file。")
        est_saving_pct += 8
    if len(image_reads) >= 3 or (image_reads and peak_context >= 120_000):
        issues.append(
            f"大量或長對話讀圖 {len(image_reads)} 次（{', '.join(image_reads[:3])}），建議 ≥3 張或 >120k 時改派 flash 子代理回傳文字結論。"
        )
        est_saving_pct += 15
    if heavy_tool_outputs >= 3:
        issues.append(
            f"主會話累積 {heavy_tool_outputs} 次大型工具輸出（≥8KB 或截斷），建議先用 --stat/count/大綱或篩選錯誤尾段。"
        )
        est_saving_pct += 12
    if peak_context >= 120_000:
        issues.append(
            f"上下文偏長（峰值 {peak_context:,} tokens / {turns} 輪），建議於 120k–180k 階段轉換時執行 /compact 或換主題開新會話。"
        )
        est_saving_pct += 25 if peak_context >= 280_000 else 15
    inherit_calls = int(subagent_models.get("inherit", 0))
    if inherit_calls > 0 and any(_is_heavy_model(m) for m in models_seen):
        issues.append(
            f"高階主模型下有 {inherit_calls} 次子代理未指定輕量 Model（預設 inherit），探索/摘要建議顯式填 flash 或 flash_lite。"
        )
        est_saving_pct += 10
    if overprovisioned_turns >= 3 and not subagent_models and dsh_calls == 0:
        issues.append(
            f"高階模型承擔 {overprovisioned_turns} 輪輕量步驟且未分流子代理，≥15k 掃描/摘要可改派 flash_lite/flash。"
        )
        est_saving_pct += 18
    if mechanical_file_edit_turns >= 5:
        issues.append(
            f"偵測到 {mechanical_file_edit_turns} 輪逐檔單筆 edit/write_file，結構化／重複批次修改建議直接寫本機腳本或用 apply_edits 一次完成，免燒 LLM Token。"
        )
        est_saving_pct += 12

    est_saving_pct = min(75, est_saving_pct)
    if not issues:
        issues.append("本次會話批次與緩存控制良好，未檢出明顯浪費熱點。")

    # Derive conversation ID from path: .../brain/<conv-id>/.system_generated/logs/transcript.jsonl
    conv_id = path.parents[2].name if len(path.parents) >= 3 else path.stem

    return {
        "conversation_id": conv_id,
        "path": str(path),
        "models": models_seen,
        "user_turns": user_turns,
        "planner_turns": turns,
        "total_input_tokens": total_prompt_tokens,
        "total_cache_read_tokens": total_cache_read,
        "uncached_input_tokens": total_uncached_input,
        "total_output_tokens": total_output,
        "avg_context_tokens": avg_context_tokens,
        "peak_context_tokens": peak_context,
        "output_share_pct": round(output_share_pct, 1),
        "warm_cache_hit_pct": round(warm_cache_hit_pct, 1),
        "avg_tools_per_tool_turn": round(avg_tools_per_turn, 2),
        "single_tool_turns": single_tool_turns,
        "tool_turns": tool_turns,
        "model_switches": model_switches,
        "cache_bust_switches_count": len(cache_bust_switches),
        "cache_bust_uncached_tokens": cache_bust_uncached_tokens,
        "duplicate_reads": dup_reads,
        "duplicate_read_count": duplicate_read_count,
        "image_reads_count": len(image_reads),
        "heavy_tool_outputs": heavy_tool_outputs,
        "overprovisioned_turns": overprovisioned_turns,
        "mechanical_file_edit_turns": mechanical_file_edit_turns,
        "subagent_models": dict(subagent_models),
        "workflow_calls": workflow_calls,
        "dsh_calls": dsh_calls,
        "estimated_saving_pct": est_saving_pct,
        "estimated_saving_note": "heuristic_rough_estimate_not_measured",
        "recommendations": issues,
    }


def format_report(
    reports: list[dict[str, Any]],
    skipped_subagents: int = 0,
    sub_ledger: dict[str, int] | None = None,
) -> str:
    if not reports:
        return "找不到本機 Antigravity 使用者對話 transcript.jsonl 紀錄（若要含子代理請加 --include-subagents）。"

    lines: list[str] = ["=== Antigravity Token Saver 會話稽核報告 ==="]
    total_in = sum(r["total_input_tokens"] for r in reports)
    total_uncached = sum(r["uncached_input_tokens"] for r in reports)
    total_cache = sum(r["total_cache_read_tokens"] for r in reports)
    total_out = sum(r["total_output_tokens"] for r in reports)
    skip_note = f"（同期另有 {skipped_subagents} 筆背景子代理）" if skipped_subagents > 0 else ""
    lines.append(
        f"主會話總帳 ({len(reports)} 個主對話{skip_note}): 總輸入 {total_in:,}（緩存命中 {total_cache:,}｜未緩存 {total_uncached:,}）| 總輸出 {total_out:,}"
    )
    if sub_ledger and sub_ledger.get("count", 0) > 0:
        sub_uncached = sub_ledger["uncached_input"]
        combined_uncached = total_uncached + sub_uncached
        sub_share = (sub_uncached / combined_uncached * 100.0) if combined_uncached > 0 else 0.0
        lines.append(
            f"背景子代理總帳 (同期 {sub_ledger['count']} 筆子代理): 總輸入 {sub_ledger['total_input']:,}（未緩存 {sub_uncached:,}，佔整體未緩存 {sub_share:.1f}%）| 總輸出 {sub_ledger['output']:,}"
        )

    for idx, r in enumerate(reports, 1):
        lines.append("")
        lines.append(
            f"[{idx}] 會話 {r['conversation_id'][:12]} | 模型: {' -> '.join(r['models'])}"
        )
        lines.append(
            f"    實測輪次: {r['planner_turns']} (用戶 {r['user_turns']}) | "
            f"平均/峰值上下文: {r['avg_context_tokens']:,} / {r['peak_context_tokens']:,} | "
            f"溫熱緩存命中: {r['warm_cache_hit_pct']}% | "
            f"未緩存輸入: {r['uncached_input_tokens']:,} | 輸出: {r['total_output_tokens']:,} ({r['output_share_pct']}%)"
        )
        lines.append(
            f"    實測明細: 切模型歸零重算 {r['cache_bust_uncached_tokens']:,} tokens ({r['cache_bust_switches_count']} 次) | "
            f"重複讀檔 {r['duplicate_read_count']} 次 | 大型工具輸出 {r['heavy_tool_outputs']} 次 | "
            f"主會話讀圖 {r['image_reads_count']} 次 | 高階輕量輪 {r['overprovisioned_turns']} 輪"
        )
        offload_parts = []
        if r["subagent_models"]:
            offload_parts.append(f"subagent={r['subagent_models']}")
        if r["workflow_calls"]:
            offload_parts.append(f"workflow={r['workflow_calls']}")
        if r["dsh_calls"]:
            offload_parts.append(f"dsh={r['dsh_calls']}")
        offload_str = ", ".join(offload_parts) if offload_parts else "無（全跑主模型）"
        lines.append(
            f"    並行效率: {r['avg_tools_per_tool_turn']} 工具/輪（單工具輪 {r['single_tool_turns']}/{r['tool_turns']}）| "
            f"分流: {offload_str} | 粗估優化空間: ~{r['estimated_saving_pct']}%（啟發式粗估，非實測值）"
        )
        for rec in r["recommendations"][:3]:
            lines.append(f"    - {rec}")
    return "\n".join(lines)


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(
        description="Audit local Antigravity transcript.jsonl files for token waste."
    )
    parser.add_argument("--path", type=str, help="Explicit path to a transcript.jsonl file")
    parser.add_argument(
        "--latest",
        type=int,
        default=1,
        help="Audit the N most recent sessions (default: 1, max: 20)",
    )
    parser.add_argument(
        "--include-subagents",
        action="store_true",
        help="Include background subagent transcripts (user_turns == 0) in --latest discovery",
    )
    parser.add_argument("--json", action="store_true", help="Output raw JSON")
    args = parser.parse_args()

    skipped_subagents = 0
    sub_ledger: dict[str, int] | None = None
    if args.path:
        paths = [Path(args.path)]
        if not paths[0].is_file():
            print(f"Error: file not found: {paths[0]}", file=sys.stderr)
            return 1
    else:
        limit = max(1, min(20, args.latest))
        paths, skipped_subagents, sub_ledger = discover_transcripts(
            limit, include_subagents=args.include_subagents
        )

    reports = [audit_transcript(p) for p in paths]
    if args.json:
        print(json.dumps(reports, ensure_ascii=False, indent=2))
    else:
        print(format_report(reports, skipped_subagents=skipped_subagents, sub_ledger=sub_ledger))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
