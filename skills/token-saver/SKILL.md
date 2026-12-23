---
name: token-saver
description: >-
  激進省 Token 模式切換、30萬防降智無縫交接包（一鍵複製到新對話）、跳窗浪費警告與本機 transcript.jsonl 實測稽核。支援
  /token-saver [eco|auto|balanced|max|handoff|audit|popup-off|popup-on|popup-always|off|mute]。
argument-hint: "[eco|auto|balanced|max|handoff|audit|popup-off|popup-on|popup-always|off|mute]"
---

# Token Saver 模式切換、30萬無縫交接與會話稽核

> 基礎 T0–T4 自動分級路由、對話品質保護與省流鐵律已透過 `rules/AGENTS.md` 在**每個新對話預設常駐生效（`eco` 激進省流模式）**；`PostInvocation` Hook 會在違反省流時跳窗顯示浪費 Token 數，並在達 **30萬（300,000）tokens**（或已 `/compact` 2 次再爆高水位、或輸入 `/token-saver handoff`）時，**0 模型 Token 自動產出無縫交接檔 `HANDOFF-latest.md` 並彈出一鍵複製視窗**，開新對話直接 `Ctrl+V` 貼上即可 100% 無縫接軌！

## `/token-saver handoff` 執行規範
當使用者輸入 `/token-saver handoff` 時：
1. 背景 `PostInvocation` Hook 會在本輪結束瞬間自動產生完整 `HANDOFF-latest.md` 並跳出**按【是(Y)】一鍵複製到剪貼簿**的桌面視窗。
2. 你只需簡潔輸出一段 **5–7 行精煉交接確認摘要**（目前目標、已完成檔案、關鍵注意事項、下一步待辦），並提醒使用者：「待會跳出視窗直接按 **【是(Y)】** 就已複製好完整無縫交接包，開新對話按 `Ctrl+V` 即可無縫接軌！」

## 指令與彈窗控制

| 指令 | 行為 |
| :--- | :--- |
| `/token-saver` / `eco` | **預設常駐激進省流**。`≥12k–15k` 任務積極分流 `flash_lite`/`flash`；`80k / 140k` 提醒 `/compact`（最多 1–2 次）；達 **30萬（300k）tokens** 自動產出無縫交接包並跳出一鍵複製換窗警報。 |
| `/token-saver handoff` | **隨時手動產出無縫交接包**並跳出【是(Y)】一鍵複製視窗，開新對話 `Ctrl+V` 無縫接軌。 |
| `/token-saver auto` | 標準省流模式（`120k / 180k` 水位線，滿 30萬同樣自動產出無縫交接包）。 |
| `/token-saver balanced` | 僅將多檔探索、批量讀圖、長日誌與大批次作業派給輕量模型。 |
| `/token-saver max` | 高難度鎖定：保留最高推理嚴謹度（T3/T4），維持並行批次、KV Cache 與 30萬無縫交接。 |
| `/token-saver popup-always` | 超過省流線未按 `/compact` 時，**每一輪**都強制跳出桌面警告視窗。 |
| `/token-saver popup-off` / `popup-on` | 關閉／開啟桌面跳出視窗（關閉彈窗時仍保留對話下方的獨立紅框警告卡）。 |
| `/token-saver off` | 於本會話關閉省流規則（關閉期間每輪會跳出警告告知「你現在沒有使用省流系統，此次浪費了 XXXXX tokens」）。 |
| `/token-saver mute` | 於本會話完全靜音所有紅框與桌面彈窗（適合投影／錄影簡報）。 |
| `/token-saver audit` | 執行 [audit_session.py](./scripts/audit_session.py) 分析本機主對話紀錄的實測 Token 浪費點與緩存命中率。 |

## 進階資源（按需讀取，平常勿載入）

- 詳細省流數學模型與子代理精簡範本：[references/routing-playbook.md](./references/routing-playbook.md)
- 實際會話 Token 浪費體檢（跨平台支援 Windows / macOS / Linux）：
  - **Windows PowerShell**：`python "$HOME\.gemini\config\plugins\token-saver\skills\token-saver\scripts\audit_session.py" --latest 5`
  - **macOS / Linux**：`python3 "$HOME/.gemini/config/plugins/token-saver/skills/token-saver/scripts/audit_session.py" --latest 5`
