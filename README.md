# AGY Token Saver（Antigravity 自動省流 ＆ 任務分級路由外掛）

開箱即用的 **Google Antigravity** 外掛：從**每個新對話第 1 輪預設啟用激進省流（`eco` 模式，目標省下 45%–60%+ 總流量／55%–75% 高階配額）**，同時**完全不影響正常聊天、討論、寫作與程式碼品質**。

針對「提醒混在 AI 內文裡根本沒注意到」與「長對話後半段注意力稀釋降智」兩大痛點，v1.6 內建 **`PostInvocation` 獨立紅框警告卡 ＋ 系統桌面最上層跳出視窗 ＋ 30萬 Token 自動無縫交接包**：
- 忘記按 `/compact`、中途亂切模型破快取或關掉省流時，立刻獨立跳窗告知**「🚨 你現在沒有使用省流系統做法！此次對話浪費了 XX,XXX tokens」**（消耗模型 **0 Token**，絕不混進回覆內文）。
- 達到 **30萬（300,000）Tokens 防降智紅線**（或同一對話已 `/compact` 滿 2 次再爆高水位、或隨時輸入 `/token-saver handoff`）時，**0 Token 自動提取原對話目標、已改檔案清單與最新進度產出 `HANDOFF-latest.md`**，跳出視窗按一下 **【是(Y)】** 即自動複製到剪貼簿——點開新對話按 `Ctrl+V` 貼上，**3 秒完成 100% 無縫接軌、智商滿血復活**！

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
- **獨立紅框警告卡 ＋ 桌面跳窗告知浪費 Token 數 ＋ 30萬 Token 自動無縫交接包（`PostInvocation`，0 模型 Token）**：
  - **絕不混進 AI 內文**：透過原生 `ERROR_MESSAGE` 獨立紅底卡片顯示於回覆下方，並同步彈出系統置頂警告視窗（支援 Windows / macOS / Linux），模型本身消耗 **0 Token**。
  - **精算本輪浪費 Token 數**：未按 `/compact` 跨過 `80k / 140k`、中途切主模型造成 KV Cache 歸零、單輪灌入 `+35k` 巨量未快取資料，或輸入 `/token-saver off` 關閉省流時，直接顯示**「🚨 你現在沒有使用省流系統做法！此次對話浪費了：XX,XXX tokens」**。
  - **🛑 30萬（300,000）Tokens 防降智自動無縫交接**：當單輪上下文達 **30萬 tokens**、或已 `/compact` 過 2 次再破 `140k`（防第 3 次有損壓縮失憶）、或累計實質消耗每滿 **30萬 tokens**（亦可隨時手動輸入 `/token-saver handoff`），自動從 `transcript.jsonl` 提煉**「專案目錄 + Artifacts 計畫檔 + 需求演進 + 已修改檔案清單 + 最新進度結論 + 舊紀錄按需索引」**寫入 `HANDOFF-latest.md`。在跳出視窗按 **【是(Y)】** 即自動寫入系統剪貼簿，開新對話 `Ctrl+V` 貼上即可無縫接軌！
- **內建實測 Token 體檢工具（`/token-saver audit`）**：零外部依賴 Python 腳本，解析本機主對話 `transcript.jsonl`（預設自動排除背景子代理紀錄，可加 `--include-subagents`），列出溫熱緩存命中率、平均／峰值上下文、切模型重算量、重複讀檔、`inherit` 誤用與大型工具輸出次數等實測數據。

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
| `/token-saver` 或 `/token-saver eco` | **預設常駐激進省流**：`≥12k` 積極分流輕量模型、`80k / 140k` 提醒 `/compact`、**30萬自動產出無縫交接包** |
| `/token-saver handoff` | **隨時手動產出無縫交接包**並跳出【是(Y)】一鍵複製到剪貼簿視窗，開新對話 `Ctrl+V` 無縫接軌 |
| `/token-saver auto` | 標準省流模式（`120k / 180k` 水位線，滿 30萬同樣自動產出無縫交接包） |
| `/token-saver balanced` | 僅分流多檔探索、讀圖、長日誌與大批次作業 |
| `/token-saver max` | 鎖定最高推理嚴謹度（T3/T4），維持並行批次、緩存保護與浪費警告 |
| `/token-saver popup-always` | 超過省流線未按 `/compact` 時，**每一輪**都跳出系統桌面警告視窗 |
| `/token-saver popup-off` / `popup-on` | 關閉／開啟桌面跳出視窗（仍保留對話下方獨立紅框警告卡） |
| `/token-saver off` | 於本會話關閉省流（每輪會跳出警告告知「沒有使用省流系統」與本輪浪費 Token 數） |
| `/token-saver mute` | 於本會話完全靜音紅框與彈窗（適合螢幕分享／簡報） |
| `/token-saver audit` | 執行本機 `transcript.jsonl` 真實 Token 浪費體檢報告 |

若要**全域開關或移除**，直接在 Antigravity 左側 **Skills & Customizations → Plugins → Token Saver** 一鍵切換即可即時生效。

---

## 目錄結構

```text
token-saver/
├── plugin.json                                     # Antigravity 外掛清單
├── hooks.json                                      # PostInvocation 獨立紅框與桌面彈窗監控設定
├── hooks/
│   └── context_watchdog.mjs                        # 浪費精算、30萬自動無縫交接包與一鍵複製跳窗腳本（0 模型 Token）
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
