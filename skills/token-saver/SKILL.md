---
name: token-saver
description: >-
  激進省 Token 模式切換、跳窗浪費警告控制與本機 transcript.jsonl 實測稽核（預設常駐 eco 激進省流且保留自然對話品質）。支援
  /token-saver [eco|auto|balanced|max|audit|popup-off|popup-on|popup-always|off|mute]。
argument-hint: "[eco|auto|balanced|max|audit|popup-off|popup-on|popup-always|off|mute]"
---

# Token Saver 模式切換、獨立警告彈窗與會話稽核

> 基礎 T0–T4 自動分級路由、對話品質保護與省流鐵律已透過 `rules/AGENTS.md` 在**每個新對話預設常駐生效（`eco` 激進省流模式）**；`PostInvocation` Hook 會在違反省流或達 **50萬（500k）tokens** 時，以**獨立紅框警告卡＋系統最上層跳出視窗**直接顯示浪費 Token 數（0 模型 Token，絕不混在 AI 回覆內文裡）。

## 對話與任務品質保證
- 省 Token 針對的是**背後代理浪費**（多餘輪次、盲讀大檔、灌 raw log、高階模型跑雜活、未 `/compact` 重送幾十萬字），**絕不犧牲正常對話、討論、寫作或教學的完整度與自然語氣**。
- 若使用者明確要求「幫我建立交接新對話」，可先產出 5 行交接摘要，經同意後呼叫 `ConversationService/CreateConversation` 建立新對話並提供 `[點此前往新對話](conversation://<id>)` 連結（Antigravity 安全機制不允許背景強行跳轉使用者當前視窗）。

## 指令與彈窗控制

| 指令 | 行為 |
| :--- | :--- |
| `/token-saver` / `eco` | **預設常駐激進省流**。`≥12k–15k` 任務積極分流 `flash_lite`/`flash`；`80k / 140k` 提醒 `/compact`；達 **50萬（500k）tokens** 強制跳出換對話警報。 |
| `/token-saver auto` | 標準省流模式（`120k / 180k` 水位線，滿 50萬同樣提醒換對話）。 |
| `/token-saver balanced` | 僅將多檔探索、批量讀圖、長日誌與大批次作業派給輕量模型。 |
| `/token-saver max` | 高難度鎖定：保留最高推理嚴謹度（T3/T4），維持並行批次、KV Cache 與水位警報。 |
| `/token-saver popup-always` | 只要超過省流線未按 `/compact`，**每一輪**都強制跳出桌面警告視窗。 |
| `/token-saver popup-off` / `popup-on` | 關閉／開啟桌面跳出視窗（關閉彈窗時仍保留對話下方的獨立紅框警告卡）。 |
| `/token-saver off` | 於本會話關閉省流規則（注意：關閉期間每輪會跳出警告告知「你現在沒有使用省流系統，此次浪費了 XXXXX tokens」）。 |
| `/token-saver mute` | 於本會話完全靜音所有紅框與桌面彈窗（適合投影／錄影簡報時暫時隱藏警告）。 |
| `/token-saver audit` | 執行 [audit_session.py](./scripts/audit_session.py) 分析本機主對話紀錄的實測 Token 浪費點與緩存命中率。 |

## 進階資源（按需讀取，平常勿載入）

- 詳細省流數學模型與子代理精簡範本：[references/routing-playbook.md](./references/routing-playbook.md)
- 實際會話 Token 浪費體檢（跨平台支援 Windows / macOS / Linux）：
  - **Windows PowerShell**：`python "$HOME\.gemini\config\plugins\token-saver\skills\token-saver\scripts\audit_session.py" --latest 5`
  - **macOS / Linux**：`python3 "$HOME/.gemini/config/plugins/token-saver/skills/token-saver/scripts/audit_session.py" --latest 5`
