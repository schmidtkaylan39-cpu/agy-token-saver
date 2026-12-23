# Token Saver 進階路由與降本手冊

> 本檔案採漸進式揭露（Progressive Disclosure）：平常執行任務時**不要**主動讀取，僅在使用者詢問省 Token 原理、CLI `/effort`／Orchestrator 設定或子代理精簡範本時才載入。

## 1. 目標省下約 50% Token 且不影響對話品質的原理（下方數字為示意，實測請用 audit）

多數人以為省 Token 只是「叫 AI 少說話、敷衍回覆」，但 Agent 對話中輸出僅佔 **5–15%**，真正吃掉 85–95% 額度的是**每多跑一輪就把整份對話歷史重送一次**的 $O(N^2)$ 輸入累積：

| 情境（相同程式碼任務） | 傳統單線重型做法 | Token Saver 分級批次做法 | 節省比例 |
| :--- | :--- | :--- | :--- |
| 主會話輪次 | 12 輪（逐一搜、讀整檔、改一檔跑一次） | 4 輪（並行批次 + 子代理摘要回傳） | 輪次 -67% |
| 每輪平均上下文 | 45k tokens（含 3 個大檔 + 整段測試 log） | 18k tokens（僅大綱、目標行與精簡結論） | 單輪體積 -60% |
| 累計輸入 Token | ~540k（全跑高階 XHigh 計費） | ~72k 主模型 + ~60k `flash`/`flash_lite` | **總成本 / 等效 Token 降 65–80%** |
| KV Cache 命中率 | 中途手切模型歸零（~20%） | 主會話不換模型，維持 80–92% 命中 | 未命中輸入 -75% |

因此我們**只砍「系統底層的重複搬運」**，完全保留對使用者的自然對話、解釋深度與語氣。

---

## 2. Antigravity 平台原生模型與強度控制對照

| 控制面 | 能否由 Agent 自動觸發？ | 適用時機 | 操作方式 |
| :--- | :--- | :--- | :--- |
| **內建子代理路由** | **可全自動** | 同一會話內分流調研、批次、讀圖、瀏覽器、單模組作業 | `invoke_subagent(..., Model="flash_lite" \| "flash" \| "pro" \| "inherit")` |
| **動態工作流路由** | **可全自動** | 5+ 檔案批次審查／修改、多階段管線 | `run_workflow` 內設 `agent(..., model="flash_lite" \| "flash", schema=...)` |
| **獨立新對話建立** | **可全自動** | 獨立背景任務、定時巡檢 | `ConversationService/CreateConversation` 指定 `"model": "flash_lite" \| "flash" \| "pro"` |
| **外部子代理（可選）** | **需使用者已安裝並開啟** | 若已安裝外部子代理（例如 DSH）並手動啟用開關 | 依工具契約指定精簡回傳格式 |
| **主會話模型（左下角選單）** | 僅使用者於 UI / CLI 設定 | 開新對話前依任務難度選：`Gemini Hydrogen`（最省輕快）→ `Gemini Helium`（均衡）→ `Gemini Carbon` / `Orchestrator`（跨檔工程）→ `Gemini Neon` / `Claude Opus 5.5`（核心架構；或用 `Claude Sonnet 5.5` 分攤獨立額度池） | Desktop 左下角模型選單 |
| **主會話推理強度** | 僅使用者於 UI / CLI 調整 | 開新對話前選：`Low` / `Medium` / `High` / `Extra High`（注意：`Gemini Carbon` 與 `Claude Sonnet/Opus 5.5` 最高為 `High`） | Desktop 模型選單子項目；CLI `--effort` |

> **關鍵警告**：在 Antigravity Desktop 上，一旦對話已有溫熱上下文，**中途切換主會話模型或思考強度會導致 Prompt KV Cache 失效**。正確做法是「開新對話前用建議檔位；進對話後靠子代理自動分流」。

---

## 3. 低 Token 子代理派發範本

派發 `research` / `self` 子代理時，務必帶上「目標路徑 + 明確問題 + 結構化回傳上限」，避免子代理把整份原始碼貼回主會話：

```text
[Task] 定位專案中處理 JWT refresh 的函式與所有呼叫點。
[Scope] 只掃 src/auth/ 與 src/api/，先用大綱或關鍵字定位，不要貼整檔原文。
[Output Contract] 嚴格 ≤ 250 字，僅輸出：
1. 符號與路徑:行號清單
2. 根因或資料流（≤ 3 點）
3. 修改風險點（≤ 2 點）
```

大量多檔作業（≥ 5 個獨立目標）改用 `run_workflow` + `model="flash_lite"` 並用 JSON `schema` 強迫結構化精簡回傳，避免主會話膨脹。

---

## 4. 零依賴運行與可選外掛協作

- **獨立運作**：不需要任何額外外掛或第三方 Python 套件，安裝後於任何 Antigravity 環境（Windows / macOS / Linux）皆開箱即用。
- **可選協同**：若本機同時裝有 `agy-fast`（批次工具）、`ponytail`（極簡寫碼）或 `agy-beautify`（監控台／可選 DSH），本外掛會自動和平協作、不衝突、不重複規則。
- **一鍵啟停全域常駐**：本外掛的 `rules/AGENTS.md` 會在每個新對話自動生效；若想暫時全域關閉，至 [Token Saver](customization://token-saver) 切換開關即可即時生效（無須重啟），或僅在單一對話輸入 `/token-saver off`。
