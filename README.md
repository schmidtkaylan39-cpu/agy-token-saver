# AGY Token Saver（Antigravity 自動省流 ＆ 任務分級路由外掛）

開箱即用的 **Google Antigravity** 外掛：從**每個新對話第 1 輪**自動啟用省流，以**省下約 50% Token 為目標**（實際幅度依任務而異，可用 `/token-saver audit` 量測），同時**完全不影響正常聊天、討論、寫作與程式碼品質**。

---

## 為什麼它省得多，卻不會變笨或變冷漠？

Agent 對話帳單中，回覆文字只佔 **5–15%**；真正燒掉 **85–95% Token** 的是「每多跑一輪就把整份對話歷史重送一次」的 $O(N^2)$ 輸入累積、把大檔／整段 log／圖片直接塞進主會話，以及用最貴的旗艦模型做機械雜活。

**Token Saver 只砍系統底層浪費，不動對人的對話品質：**
- **自然對話保護（Golden Rule）**：一般聊天、腦力激盪、文案撰寫、翻譯或概念解說時，保持自然完整回覆、不強制行數上限、不顯示干擾性的路由標籤。
- **自動任務分級路由（T0–T4）**：
  - `T0`（對話 / 1–2 小檔查詢 / 微調）：主代理 1 輪直做，不花子代理啟動開銷。
  - `T1`（批次重命名、格式化、log / diff 摘要）：自動派給 `Model="flash_lite"` 子代理或 `run_workflow(model="flash_lite")`。
  - `T2`（程式碼庫調研、**截圖／圖片審閱**、瀏覽器操作、單模組功能與測試）：自動派給 `Model="flash"` 子代理（圖片必隔離，避免主會話 KV Cache 失效與延遲飆升）。
  - `T3`（跨模組重構、疑難除錯）：`flash` 先唯讀定位 → 主模型集中實作與驗證。
  - `T4`（架構、併發、資安、資料遷移）：主模型全權高強度主導，絕不省安全驗證。
- **並行批次 + 上下文防火牆 + 智慧換窗／壓縮**：合併同輪獨立工具呼叫、大檔先大綱後區間讀、測試日誌只留關鍵錯誤、溫熱會話不亂切主模型以免 KV Cache 歸零；同任務達 120k–150k tokens 提醒 `/compact`，僅在長對話切換無關新主題時溫和建議開新對話並可附 5 行交接摘要（絕不擅自開新窗）。
- **低 Token 真實水位 ＆ KV Cache 監控 Hook（`PreInvocation`）**：內建零依賴本機腳本讀取真實 `transcript.jsonl`，上下文跨過 **120k / 180k**（`eco` 模式為 **80k / 140k**）或偵測到溫熱會話中途換模型導致 **KV Cache 歸零** 時，注入一次性簡短提示（只在跨線那一輪約 60 tokens，平常完全靜默）；執行 `/compact` 後自動重置，輸入 `/token-saver off` 靜音。
- **內建真實 Token 體檢工具（`/token-saver audit`）**：零外部依賴 Python 腳本，直接解析本機 `transcript.jsonl`，列出溫熱緩存命中率、平均／峰值上下文、切模型重算量、重複讀檔與單工具串行次數等實測數據（並附啟發式粗估參考）。

> **關於「自動切換主模型與 `/effort`」的誠實說明**
> Antigravity 平台目前不開放代理程式以工具直接改寫「當前主會話」的模型或 `/effort`（僅供使用者於 UI / CLI 手動選擇），且在已有上下文的溫熱會話中途切換主模型會**清空 KV Prompt Cache**、反而更耗 Token。因此本外掛在會話內透過 `invoke_subagent` / `run_workflow` **自動降檔分流**以守住 85–95% 緩存命中率，並僅在多步任務起點提供一行新開會話的模型與 `/effort` 建議。

---

## 一鍵安裝（給夥伴使用）

無須安裝任何第三方套件，**不用重啟 Antigravity**，安裝後開一個新對話即自動生效！

### Windows（PowerShell）
```powershell
git clone https://github.com/schmidtkaylan39-cpu/agy-token-saver.git "$HOME\.gemini\config\plugins\token-saver"
```

### macOS / Linux
```bash
git clone https://github.com/schmidtkaylan39-cpu/agy-token-saver.git "$HOME/.gemini/config/plugins/token-saver"
```

### 更新至最新版本
```bash
git -C ~/.gemini/config/plugins/token-saver pull
```

### 驗證是否正確載入（可選）
如果你有安裝 `agy` CLI，可直接執行官方嚴格驗證：
```bash
agy plugin validate ~/.gemini/config/plugins/token-saver --strict
```
或在 Antigravity 任意對話輸入 `/token-saver audit` 立即體檢本機最近會話的真實 Token 消耗。

---

## 指令與模式切換

新對話預設為 **`auto` 模式**，隨時可用斜線指令覆寫：

| 指令 | 說明 |
| :--- | :--- |
| `/token-saver` 或 `/token-saver auto` | 預設常駐模式：保護對話品質，工程任務自動 T1–T4 分流與批次省流 |
| `/token-saver eco` | 極致省流：更積極分流輕量模型、80k 即提醒 `/compact` |
| `/token-saver balanced` | 僅分流多檔探索、讀圖、長日誌與大批次作業 |
| `/token-saver max` | 鎖定最高推理嚴謹度（T3/T4），僅維持並行批次與緩存保護 |
| `/token-saver audit` | 執行本機 `transcript.jsonl` 真實 Token 浪費體檢報告 |
| `/token-saver off` | 僅於**當前會話**暫時關閉省流規則 |

若要**全域開關或移除**，直接在 Antigravity 左側 **Skills & Customizations → Plugins → Token Saver** 一鍵切換即可即時生效。

---

## 目錄結構

```text
token-saver/
├── plugin.json                                     # Antigravity 外掛清單
├── hooks.json                                      # 上下文水位與快取監控 Hook 設定
├── hooks/
│   └── context_watchdog.mjs                        # PreInvocation 本地快速監控腳本（<5ms，跨線才提示）
├── rules/
│   └── AGENTS.md                                   # 25 行極簡常駐規則（每個新對話自動生效）
└── skills/
    └── token-saver/
        ├── SKILL.md                                # /token-saver 模式切換與稽核入口
        ├── references/
        │   └── routing-playbook.md                 # 進階省流數學帳與範本（按需載入，平常 0 Token）
        └── scripts/
            └── audit_session.py                    # 零依賴 Python 會話 Token 體檢腳本
```

## License

MIT
