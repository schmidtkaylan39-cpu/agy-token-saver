---
name: token-saver
description: >-
  激進省 Token 模式切換、50萬 Token 自動產出對話內一鍵複製無縫交接 Prompt、獨立紅框浪費警告與本機 transcript.jsonl 實測稽核。支援
  /token-saver [eco|auto|balanced|max|handoff|audit|off|mute]。
argument-hint: "[eco|auto|balanced|max|handoff|audit|off|mute]"
---

# Token Saver 模式切換、50萬對話內交接 Prompt 與會話稽核

> 基礎 T0–T4 自動分級路由、對話品質保護與省流鐵律已透過 `rules/AGENTS.md` 在**每個新對話預設常駐生效（`eco` 激進省流模式）**；不彈任何干擾或易被系統攔截的外部桌面視窗，全部直接在 Antigravity 對話內完成：
> 1. **違反省流獨立紅框警告卡（階梯式每階提醒 2 次，0 模型 Token）**：跨過 `80k`、`140k`、之後每 `+80k` 階梯各提醒 **2 次**即靜默（防視覺麻痺；切模型破快取、單輪 `+35k` 爆灌、關閉省流或滿 50萬則當輪必跳），於回覆下方獨立紅框直接顯示「你現在沒有使用省流系統做法！此次對話浪費了 XX,XXX tokens」。
> 2. **程式碼優先（Code-Over-LLM）＆ 反 AI 垃圾（Anti-Slop）**：程式能解決的結構化／重複工作直接跑腳本不燒 LLM；不主動生出沒人要的長篇 `.md` 總結檔；大範圍模糊調查先給 15 行地圖再深挖，保護人類認知頻寬。
> 3. **滿 50萬（500,000）Tokens 直接在對話內產出「保留試錯洞見」的可複製 Prompt**：上下文達 **50萬 tokens**（或輸入 `/token-saver handoff`）時，直接推薦左下角選單對應模型與強度，並輸出含**「關鍵決策原因與已排除死路（Why & Dead Ends）」**的 ```` ```markdown ```` 無縫交接 Prompt 區塊！

## `/token-saver handoff` 與 50萬自動交接執行規範
當達到 50萬 tokens 或使用者輸入 `/token-saver handoff` 時，必須**嚴格使用 Antigravity 左下角模型選單的真實名稱與實際支援的強度檔位**，依「剩餘下一步任務」推薦最省配額的組合（禁止寫出選單上沒有的 `Gemini Flash` / `Gemini Pro` 或不存在的強度檔位）：

- **A. 先在區塊上方醒目列出「🎯 新對話建議模型與強度（左下角選單）」**：
  - **收尾確認、寫文件、翻譯、格式化、簡單問答** → **`Gemini Hydrogen (Low)`** 或 **`Gemini Helium (Low)`**（最輕快、消耗 Gemini 配額最少）
  - **常規功能開發、UI 微調、單模組改碼、補測試** → **`Gemini Hydrogen (Medium)`** 或 **`Gemini Helium (Medium)`**（若 Gemini 5 小時配額吃緊，可改選獨立配額池的 **`Claude Sonnet 5.5 (Medium)`**）
  - **跨檔案重構、複雜除錯、多模組串接、效能調優** → **`Gemini Carbon (High)`** 或 **`Orchestrator`**（若想分攤 Gemini 配額可選 **`Claude Sonnet 5.5 (High)`**；注意 Carbon 與 Claude 最高為 `High`，無 `Extra High`）
  - **核心架構設計、高併發、資安審查、極難疑難雜症** → 才推薦 **`Gemini Neon (High / Extra High)`** 或 **`Claude Opus 5.5 (High)`**
- **B. 接著輸出獨立的 ```` ```markdown ```` 程式碼區塊**（方便點擊右上角 **Copy** 一鍵複製貼到新對話），內容包含：
  1. `[Token Saver 無縫交接包]` 標題、工作區／專案路徑與上述左下角選單建議模型／強度
  2. 任務總目標與目前已完成進度
  3. 已新增／修改的關鍵檔案清單
  4. 關鍵決策原因與已排除的死路（Why & Dead Ends：寫明為什麼這樣做、試過哪條路不通切勿重踩，避免空洞總結失憶）
  5. 下一步明確待辦事項

## 指令清單

| 指令 | 行為 |
| :--- | :--- |
| `/token-saver` / `eco` | **預設常駐激進省流**。`≥12k–15k` 積極分流 `flash_lite`/`flash`；`80k / 140k` 紅框提醒 `/compact`；達 **50萬（500k）tokens** 直接在對話內產出一鍵複製交接 Prompt。 |
| `/token-saver handoff` | **隨時在對話內直接產出無縫交接 Prompt 區塊**（點右上角 Copy → 開新對話 `Ctrl+V` 無縫接軌）。 |
| `/token-saver auto` | 標準省流模式（`120k / 180k` 水位線，滿 50萬同樣自動在對話內產出交接 Prompt）。 |
| `/token-saver balanced` | 僅將多檔探索、批量讀圖、長日誌與大批次作業派給輕量模型。 |
| `/token-saver max` | 高難度鎖定：保留最高推理嚴謹度（T3/T4），維持並行批次、KV Cache 與 50萬交接 Prompt。 |
| `/token-saver off` | 於本會話關閉省流規則（關閉期間下方紅框會提示「沒有使用省流系統」與本輪浪費 Token 數）。 |
| `/token-saver mute` | 於本會話完全靜音下方紅框與自動交接提示（適合投影／錄影簡報）。 |
| `/token-saver audit` | 執行 [audit_session.py](./scripts/audit_session.py) 分析本機主對話紀錄的實測 Token 浪費點與緩存命中率。 |

## 進階資源（按需讀取，平常勿載入）

- 詳細省流數學模型與子代理精簡範本：[references/routing-playbook.md](./references/routing-playbook.md)
- 實際會話 Token 浪費體檢（跨平台支援 Windows / macOS / Linux）：
  - **Windows PowerShell**：`python "$HOME\.gemini\config\plugins\token-saver\skills\token-saver\scripts\audit_session.py" --latest 5`
  - **macOS / Linux**：`python3 "$HOME/.gemini/config/plugins/token-saver/skills/token-saver/scripts/audit_session.py" --latest 5`
