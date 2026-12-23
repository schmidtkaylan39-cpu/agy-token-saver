---
name: token-saver
description: >-
  省 Token 模式切換與會話 Token 稽核（已隨 token-saver 外掛於每個新對話常駐啟用 auto 模式，
  省流同時保留自然對話品質）。支援 /token-saver [auto|eco|balanced|max|audit|off]
  調整省流強度、執行本機 transcript.jsonl Token 浪費體檢，或查閱進階模型／/effort 路由手冊。
  當使用者提到省token、省額度、切換省流模式（eco/balanced/max/off）、自動切換模型、
  調整思考強度或稽核 token 消耗時觸發。
argument-hint: "[auto|eco|balanced|max|audit|off]"
---

# Token Saver 模式切換與會話稽核

> 基礎 T0–T4 自動分級路由、對話品質保護與省流鐵律已透過本外掛的 `rules/AGENTS.md` 在**每個新對話預設常駐生效（`auto` 模式）**；本 Skill 負責切換強度檔位、關閉省流或執行真實 Token 稽核。

## 對話品質保證
- 省 Token 針對的是**背後代理浪費**（多餘輪次、盲讀大檔、灌 raw log、高階模型跑雜活），**絕不犧牲正常對話、討論、寫作或教學的完整度與自然語氣**。
- 純聊天、腦力激盪、文案撰寫與概念解說時，不強制字數上限、不輸出技術路由標籤。

## 模式切換

| 指令 | 行為 |
| :--- | :--- |
| `/token-saver` / `auto` | 預設常駐模式。保護對話體驗，對工程／調研任務自動 T1–T4 分流與並行批次，目標省 **50–65% Token**。 |
| `/token-saver eco` | 極致省流：能派 `flash_lite`/`flash`（或已開啟的外部子代理）就絕不佔主模型上下文；工具任務回覆精簡；80k 即提醒 `/compact`。 |
| `/token-saver balanced` | 僅將多檔探索、讀圖、長日誌與批次作業派給輕量模型，常規改碼由主模型直接完成。 |
| `/token-saver max` | 高難度鎖定：保留最高推理嚴謹度（T3/T4），僅執行並行批次與 KV Cache 防護。 |
| `/token-saver audit` | 執行 [audit_session.py](./scripts/audit_session.py) 分析本機對話紀錄的實際 Token 浪費點與緩存命中率。 |
| `/token-saver off` | 僅於**本會話**停用省流規則並靜音水位提醒 Hook（若要全域關閉請至 [Token Saver](customization://token-saver) 停用外掛）。 |

## 平台邊界說明
- **會話內自動切換**：透過 `invoke_subagent(Model="flash_lite" | "flash" | "pro")`、`run_workflow(model=...)` 與 `ConversationService/CreateConversation(model=...)` 全自動分流。
- **主會話模型與 `/effort`**：Antigravity 不提供代理工具直接改寫當前主會話模型／強度；溫熱會話（> 20k tokens）禁止建議中途切換主模型（會清空 KV Cache），僅在新開無關主題時給出開窗建議。

## 進階資源（按需讀取，平常勿載入）

- 詳細省流數學模型、CLI `/effort` 與 Orchestrator 搭配、子代理精簡 Prompt 範本：[references/routing-playbook.md](./references/routing-playbook.md)
- 實際會話 Token 浪費體檢（僅在 `/token-saver audit` 或使用者要求稽核時執行；腳本位於本 skill 同目錄的 `./scripts/audit_session.py`，跨平台支援 Windows / macOS / Linux）：
  - **Windows PowerShell**：`python "$HOME\.gemini\config\plugins\token-saver\skills\token-saver\scripts\audit_session.py" --latest 5`
  - **macOS / Linux**：`python3 "$HOME/.gemini/config/plugins/token-saver/skills/token-saver/scripts/audit_session.py" --latest 5`
