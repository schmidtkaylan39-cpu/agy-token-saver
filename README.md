# AGY Token Saver（Antigravity 自動省流 ＆ 任務分級路由外掛）

開箱即用的 **Google Antigravity** 外掛：從**每個新對話第 1 輪預設啟用激進省流（`eco` 模式，目標省下 45%–60%+ 總流量／55%–75% 高階配額）**，同時**完全不影響正常聊天、討論、寫作與程式碼品質**。

針對「提醒混在 AI 內文裡根本沒注意到」與「長對話破 50萬 Token 換窗交接麻煩」兩大痛點，v1.7 全部在 **Antigravity 對話介面內原生完成（不彈任何干擾或易被系統攔截的外部桌面視窗）**：
- **獨立紅框浪費警告卡（階梯式每階提醒 2 次，0 模型 Token）**：跨過 `80k` → `140k` → 之後每 `+80k`（`220k`、`300k`…）各提醒 **2 次**即靜默（避免每輪連跳造成視覺麻痺；若發生中途切模型破快取、單輪 `+35k` 爆灌或關閉省流則立即跳出），直接在回覆下方獨立紅框顯示**「🚨 你現在沒有使用省流系統做法！此次對話浪費了 XX,XXX tokens」**。
- **程式碼優先（Code-Over-LLM）＋ 反 AI 垃圾（Anti-Slop）保護人類認知負荷**：結構化／重複性批次工作（批量改名、正則替換、大 Log/JSON/CSV 統計）直接跑一行本機腳本解決，連輕量 LLM 都不燒；禁止主動產出使用者未要求的長篇 `.md` 垃圾文件，大範圍調查先給 `<=15` 行高層地圖確認方向再深挖。
- **滿 50萬（500,000）Tokens 直接在對話內產出「左下角選單建議模型＆強度 ＋ 保留試錯洞見的交接 Prompt」**：上下文到達 **50萬 tokens**（或隨時輸入 `/token-saver handoff`）時，直接對應 **Antigravity 左下角選單真實模型與強度**推薦最省配額檔位，並附上含**「關鍵決策原因與已排除死路（Why & Dead Ends）」**的 ```` ```markdown ```` **無縫交接 Prompt 區塊**——先選好模型 → 點右上角 **Copy** 貼上，不重踩死路、**2 秒無縫接軌**！

---

## 為什麼它省得多，卻不會變笨或變冷漠？

Agent 對話帳單中，回覆文字只佔 **5–15%**；真正燒掉 **85–95% Token** 的是「每多跑一輪就把整份對話歷史重送一次」的 $O(N^2)$ 輸入累積、把大檔／整段 log／圖片直接塞進主會話，以及用最貴的旗艦模型做機械雜活。

**Token Saver 只砍系統底層浪費，不動對人的對話品質：**
- **自然對話保護（Golden Rule）**：一般聊天、腦力激盪、文案撰寫、翻譯或概念解說時，保持自然完整回覆、不強制行數上限、不顯示干擾性的路由標籤。
- **自動任務分級路由（預設 `eco` 激進省流，`≥12k–15k` 子代理門檻）**：
  - 子代理冷啟動實測約需 `10k–15k` 未快取輸入，小任務不亂派子代理；超過 `12k–15k` 上下文影響（或瀏覽器任務）立刻分流，且探索／工具子代理**強制顯式指定 `Model="flash_lite"` 或 `"flash"`**（杜絕預設 `inherit` 偷跑昂貴主模型）：
  - `T0`（對話 / 1–2 小檔微調 / `<12k` diff 與 log / `<80k` 會話下 **1–2 張需看像素細節的 UI 截圖**）：主代理 1 輪直做，0 冷啟動開銷且不失真。
  - `T1`（批次重命名、格式化、`≥12k` 長 log / diff 摘要）：派給 `Model="flash_lite"` 子代理或 `run_workflow(model="flash_lite")`。
  - `T2`（`≥3` 檔程式碼庫調研、瀏覽器操作、`≥3` 張批量／OCR 讀圖或 `≥80k` 對話讀圖）：派給 `Model="flash"` 子代理只回純文字結論。
  - `T3`（跨模組重構、疑難除錯）：`flash` 先唯讀定位（`≥12k` 掃描）→ 主模型集中實作與驗證。
  - `T4`（架構、併發、資安、資料遷移）：主模型全權高強度主導，絕不省安全驗證。
- **對話下方獨立紅框浪費警告卡 ＋ 滿 50萬 Token 對話內直接產出交接 Prompt**：
  - **獨立紅框絕不混進 AI 內文**：透過 `PostInvocation` 原生 `ERROR_MESSAGE` 獨立紅底卡片顯示於回覆下方，模型本身消耗 **0 Token**，無任何外部桌面彈窗。
  - **精算本輪浪費 Token 數**：未按 `/compact` 跨過 `80k / 140k`、中途切主模型造成 KV Cache 歸零、單輪灌入 `+35k` 巨量未快取資料，或輸入 `/token-saver off` 關閉省流時，直接顯示**「🚨 你現在沒有使用省流系統做法！此次對話浪費了：XX,XXX tokens」**。
  - **🛑 滿 50萬（500,000）Tokens 直接輸出「左下角選單建議模型／強度 ＋ 可複製交接 Prompt」**：平常 `PreInvocation` 100% 靜默（0 Token）；一旦上下文達 **50萬 tokens**（或隨時輸入 `/token-saver handoff`），直接針對**下一步剩餘工作量**推薦 Antigravity 左下角選單對應檔位（`Gemini Hydrogen` / `Gemini Helium` / `Gemini Carbon` / `Orchestrator` / `Gemini Neon` / `Claude Sonnet 5.5` / `Claude Opus 5.5` 與對應的 `Low` / `Medium` / `High` / `Extra High`），並輸出獨立 ```` ```markdown ```` **無縫交接 Prompt 區塊**，開新對話先選好建議模型再貼上，雙重省流！
- **內建實測 Token 體檢工具（`/token-saver audit`）**：零外部依賴 Python 腳本，同時列出**「主會話總帳 vs. 同期背景子代理總帳（一眼看穿背景子代理吃掉多少未快取額度）」**、溫熱緩存命中率、切模型重算量、逐檔機械改碼（建議改寫腳本）、`inherit` 誤用與大型工具輸出次數。

> **關於「自動切換主模型與 `/effort`」的誠實說明**
> Antigravity 平台目前不開放代理程式以工具直接改寫「當前主會話」的模型或 `/effort`（僅供使用者於 UI / CLI 手動選擇），且在已有上下文的溫熱會話中途切換主模型會**清空 KV Prompt Cache**、反而重算數萬至數十萬未快取 Token。因此本外掛在會話內透過 `invoke_subagent` / `run_workflow` **自動降檔分流**以守住 85–95% 緩存命中率，並僅在建議為無關新主題開新對話時才附上主模型與 `/effort` 檔位建議。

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

新對話預設為 **`eco` 激進省流模式**，隨時可用斜線指令覆寫：

| 指令 | 說明 |
| :--- | :--- |
| `/token-saver` 或 `/token-saver eco` | **預設常駐激進省流**：`≥12k` 積極分流輕量模型、`80k / 140k` 紅框提醒 `/compact`、**滿 50萬直接在對話內產出交接 Prompt** |
| `/token-saver handoff` | **隨時直接在對話內產出無縫交接 Prompt 區塊**（點區塊右上角 Copy → 開新對話貼上） |
| `/token-saver auto` | 標準省流模式（`120k / 180k` 水位線，滿 50萬同樣自動在對話內產出交接 Prompt） |
| `/token-saver balanced` | 僅分流多檔探索、讀圖、長日誌與大批次作業 |
| `/token-saver max` | 鎖定最高推理嚴謹度（T3/T4），維持並行批次、緩存保護與浪費警告 |
| `/token-saver off` | 於本會話關閉省流（下方紅框會提示「沒有使用省流系統」與本輪浪費 Token 數） |
| `/token-saver mute` | 於本會話完全靜音紅框與自動交接提示（適合螢幕分享／簡報） |
| `/token-saver audit` | 執行本機 `transcript.jsonl` 真實 Token 浪費體檢報告 |

若要**全域開關或移除**，直接在 Antigravity 左側 **Skills & Customizations → Plugins → Token Saver** 一鍵切換即可即時生效。

---

## 目錄結構

```text
token-saver/
├── plugin.json                                     # Antigravity 外掛清單
├── hooks.json                                      # PreInvocation (50萬交接) + PostInvocation (獨立紅框警告)
├── hooks/
│   └── context_watchdog.mjs                        # 浪費精算紅框卡與 50萬對話內自動交接 Prompt 觸發器（無外部彈窗）
├── rules/
│   └── AGENTS.md                                   # 21 行極簡常駐規則（常駐底噪減約 43%、開新窗即生效）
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
