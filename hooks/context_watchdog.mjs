#!/usr/bin/env node
/**
 * Token Saver v1.7 — Standalone In-Chat Waste Warning Card & 500k (50萬) Auto Handoff Prompt
 *
 * Pure in-chat Antigravity UI integration (zero external OS desktop popups, <5ms execution):
 * 1. PreInvocation: Completely silent (0 tokens) during normal work. Only when conversation
 *    context reaches ~50萬 (490k+/500k+ tokens) or the user runs `/token-saver handoff`,
 *    injects a one-time instruction so the AI appends a ready-to-copy ```markdown Handoff Prompt
 *    code block (with Antigravity's 1-click Copy button) right at the end of its reply.
 * 2. PostInvocation: Renders a standalone native red ERROR_MESSAGE card below the reply (0 model
 *    tokens, never mixed into AI prose) reporting exact wasted tokens when eco/auto rules are
 *    violated, plus an immediate fallback Handoff Prompt if a single turn jumped past 50萬.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_SCAN_BYTES = 4 * 1024 * 1024;
const MAX_STATE_ENTRIES = 60;
const STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SCHEMA_VERSION = 6;

const SWITCH_CHAT_LIMIT = 500000; // 50萬 Token 換對話門檻
const PRE_HANDOFF_TRIGGER = 490000; // 接近 50萬當輪即直接讓 AI 順手產出交接 Prompt（免多花一輪）
const HANDOFF_REPEAT_STEP = 100000; // 超過 50萬後若仍繼續對話，每 +10萬（60萬、70萬…）再次自動更新 Prompt
const WATERMARK_LADDER_STEP = 80000; // 過 hardLimit (140k/180k) 後每 +80k 為下一階梯
const WARNS_PER_WATERMARK_TIER = 2; // 每個水位階梯（80k -> 140k -> 220k -> 300k...）固定提醒 2 次即靜默，防視覺疲勞

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function toAsciiJson(obj) {
  return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (ch) => {
    return "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0");
  });
}

function getBaseDataDir() {
  const baseDir = process.env.PLUGIN_DATA
    ? path.resolve(process.env.PLUGIN_DATA)
    : path.join(os.tmpdir(), "agy-token-saver-watchdog");
  try {
    fs.mkdirSync(baseDir, { recursive: true });
  } catch {
    // Best-effort
  }
  return baseDir;
}

function getStateFilePath() {
  return path.join(getBaseDataDir(), "watchdog-state.json");
}

function loadState(stateFile) {
  try {
    const raw = fs.readFileSync(stateFile, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveState(stateFile, state) {
  try {
    const now = Date.now();
    const entries = Object.entries(state)
      .filter(([, v]) => v && typeof v === "object" && now - (v.updatedAt || 0) < STATE_TTL_MS)
      .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
      .slice(0, MAX_STATE_ENTRIES);
    const trimmed = Object.fromEntries(entries);
    const tmp = `${stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(trimmed), "utf8");
    fs.renameSync(tmp, stateFile);
  } catch {
    // Never break hook execution
  }
}

function parseArgVal(raw) {
  if (typeof raw !== "string") return raw;
  const s = raw.trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("{") && s.endsWith("}")) ||
    (s.startsWith("[") && s.endsWith("]"))
  ) {
    try {
      return JSON.parse(s);
    } catch {
      return raw;
    }
  }
  return raw;
}

function cleanUserRequestText(rawContent) {
  const s = String(rawContent || "");
  const m = s.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  const body = (m ? m[1] : s.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")).trim();
  return body.replace(/\s+/g, " ").slice(0, 220);
}

function analyzeTranscript(transcriptPath) {
  const empty = {
    isUserConv: false,
    lastUserStepIdx: -1,
    latestPlanner: null,
    prevPlanner: null,
    turnSteps: [],
    allEvents: [],
  };
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return empty;
  const stat = fs.statSync(transcriptPath);
  if (stat.size <= 0) return empty;

  const readSize = Math.min(stat.size, MAX_SCAN_BYTES);
  const start = stat.size - readSize;
  const buf = Buffer.alloc(readSize);
  const fd = fs.openSync(transcriptPath, "r");
  try {
    fs.readSync(fd, buf, 0, readSize, start);
  } finally {
    fs.closeSync(fd);
  }

  let isUserConv = false;
  if (start > 0) {
    const headBuf = Buffer.alloc(Math.min(stat.size, 16384));
    const hfd = fs.openSync(transcriptPath, "r");
    try {
      fs.readSync(hfd, headBuf, 0, headBuf.length, 0);
    } finally {
      fs.closeSync(hfd);
    }
    if (headBuf.toString("utf8").includes('"USER_INPUT"')) isUserConv = true;
  }

  const lines = buf.toString("utf8").split(/\r?\n/);
  const minIdx = start > 0 ? 1 : 0;
  const events = [];

  for (let i = minIdx; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const hasUser = line.includes('"USER_INPUT"');
    const hasPlanner = line.includes('"PLANNER_RESPONSE"');
    if (!hasUser && !hasPlanner) continue;
    try {
      const obj = JSON.parse(line);
      if (!obj) continue;
      if (obj.type === "USER_INPUT") {
        isUserConv = true;
        events.push(obj);
      } else if (obj.type === "PLANNER_RESPONSE") {
        events.push(obj);
      }
    } catch {
      // Ignore partial line
    }
  }

  let lastUserPos = -1;
  let lastUserStepIdx = -1;
  let latestPlanner = null;
  for (let i = events.length - 1; i >= 0; i--) {
    if (!latestPlanner && events[i].type === "PLANNER_RESPONSE") {
      latestPlanner = events[i];
    }
    if (lastUserPos === -1 && events[i].type === "USER_INPUT") {
      lastUserPos = i;
      lastUserStepIdx = Number(events[i].step_index ?? i);
    }
    if (latestPlanner && lastUserPos !== -1) break;
  }

  if (lastUserPos === -1) {
    const planners = events.filter((e) => e.type === "PLANNER_RESPONSE");
    return {
      isUserConv,
      lastUserStepIdx: -1,
      latestPlanner,
      prevPlanner: planners.length >= 2 ? planners[planners.length - 2] : null,
      turnSteps: planners.length >= 1 ? [planners[planners.length - 1]] : [],
      allEvents: events,
    };
  }

  let prevPlanner = null;
  for (let i = lastUserPos - 1; i >= 0; i--) {
    if (events[i].type === "PLANNER_RESPONSE") {
      prevPlanner = events[i];
      break;
    }
  }

  const turnSteps = [];
  for (let i = lastUserPos + 1; i < events.length; i++) {
    if (events[i].type === "PLANNER_RESPONSE") {
      turnSteps.push(events[i]);
    }
  }

  return {
    isUserConv,
    lastUserStepIdx,
    latestPlanner,
    prevPlanner,
    turnSteps,
    allEvents: events,
  };
}

function buildFallbackPromptText({ convId, cwd, workspacePaths, latestContext, allEvents }) {
  const userRequests = [];
  const touchedFiles = [];
  const touchedSet = new Set();
  let lastReply = "";

  const addFile = (fp) => {
    const clean = String(fp || "").trim();
    if (!clean || touchedSet.has(clean)) return;
    touchedSet.add(clean);
    touchedFiles.push(clean);
  };

  for (const ev of allEvents) {
    if (ev.type === "USER_INPUT") {
      const txt = cleanUserRequestText(ev.content);
      if (txt && !/^\/compact$/i.test(txt) && !/^\/token-saver(?:\s+\S+)?$/i.test(txt)) {
        userRequests.push(txt);
      }
    } else if (ev.type === "PLANNER_RESPONSE") {
      const tcs = Array.isArray(ev.tool_calls) ? ev.tool_calls : [];
      for (const tc of tcs) {
        const name = String(tc?.name || "");
        const args = tc?.args || {};
        if (name === "write_file" || name === "edit_file") {
          addFile(parseArgVal(args.Path));
        } else if (name.includes("apply_edits")) {
          const baseCwd = String(parseArgVal(args.cwd) || "");
          const edits = parseArgVal(args.edits);
          if (Array.isArray(edits)) {
            for (const ed of edits) {
              if (ed && ed.path) {
                addFile(baseCwd ? path.join(baseCwd, String(ed.path)) : String(ed.path));
              }
            }
          }
        }
      }
      if (tcs.length === 0 && typeof ev.content === "string" && ev.content.trim()) {
        lastReply = ev.content.trim().replace(/\s+/g, " ").slice(0, 360);
      }
    }
  }

  const ws =
    Array.isArray(workspacePaths) && workspacePaths.length > 0
      ? workspacePaths.join(", ")
      : cwd || "同原工作區";
  const goal = userRequests[0] || "延續上一對話任務";
  const recent = userRequests.slice(-3).join(" → ");
  const files = touchedFiles.slice(-10).join("、") || "（無檔案寫入紀錄）";
  const modelAdvice =
    touchedFiles.length >= 4
      ? "Gemini Carbon · High（或 Orchestrator；若 Gemini 額度吃緊可選 Claude Sonnet 5.5 · High；若僅剩簡單收尾可降為 Gemini Hydrogen · Medium）"
      : touchedFiles.length >= 1
        ? "Gemini Hydrogen · Medium 或 Gemini Helium · Medium（適合常規單模組開發與測試；遇複雜跨檔除錯再選 Gemini Carbon · High）"
        : "Gemini Hydrogen · Low（適合收尾確認、寫文件、整理或輕量問答，最省額度）";

  return [
    `🎯 開新對話左下角選單建議先選：${modelAdvice}`,
    "",
    `[Token Saver 無縫交接 Prompt — 接續原對話 ${convId.slice(0, 8)}（原上下文 ${fmtNum(latestContext)} tokens）]`,
    `1. 工作區：${ws}`,
    `2. 初始目標：${goal}`,
    `3. 最近進度演進：${recent}`,
    `4. 已修改關鍵檔案：${files}`,
    lastReply ? `5. 上一輪完成狀態與決策脈絡：${lastReply}` : null,
    `6. 原對話完整紀錄索引（僅在需要確認試錯細節時按區間讀取，勿整檔讀）：brain/${convId}/.system_generated/logs/transcript.jsonl`,
    "請直接接手上述脈絡與已完成進度（勿重複已完成工作或已排除的失敗路徑），協助我繼續下一步：",
  ]
    .filter((x) => x !== null)
    .join("\n");
}

function fmtK(tokens) {
  return `${Math.round(tokens / 1000)}k`;
}

function fmtNum(tokens) {
  return Math.round(tokens).toLocaleString("en-US");
}

function buildPreSystemMessage(text) {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: text,
        },
      },
    ],
  };
}

function buildErrorBannerResult(userMessage) {
  return {
    injectSteps: [
      {
        errorMessage: {
          userMessage,
        },
      },
    ],
  };
}

function createDefaultRecord() {
  return {
    schemaVersion: SCHEMA_VERSION,
    mode: "eco", // Default aggressive eco mode
    disabled: false, // /token-saver off -> warns every turn with wasted tokens
    silent: false, // /token-saver mute -> complete silence
    watermarkTier: 0, // 0 = <soft, 1 = soft (80k), 2 = hard (140k), 3 = +80k (220k)...
    watermarkTierCount: 0, // warns emitted in current watermarkTier (capped at WARNS_PER_WATERMARK_TIER = 2)
    lastHandoffTier: 0, // 0 = <500k, 1 = 500k, 2 = 600k...
    lastPreInjectedUserStep: -1,
    preHandoffInjectedUserStep: -1,
    lastEvaluatedStep: -1,
    lastModel: "",
    lastContext: 0,
    updatedAt: Date.now(),
  };
}

function computeWatermarkTier(contextTokens, softLimit, hardLimit) {
  if (contextTokens < softLimit) return 0;
  if (contextTokens < hardLimit) return 1;
  return 2 + Math.floor((contextTokens - hardLimit) / WATERMARK_LADDER_STEP);
}

function getWatermarkTierThreshold(tier, softLimit, hardLimit) {
  if (tier <= 0) return 0;
  if (tier === 1) return softLimit;
  return hardLimit + (tier - 2) * WATERMARK_LADDER_STEP;
}

function migrateRecord(existing) {
  if (!existing || typeof existing !== "object") return createDefaultRecord();
  if (existing.schemaVersion === SCHEMA_VERSION) return existing;
  const mode = existing.schemaVersion >= 2 && existing.mode ? existing.mode : "eco";
  const softLimit = mode === "eco" ? 80000 : 120000;
  const hardLimit = mode === "eco" ? 140000 : 180000;
  const lastContext = Number(existing.lastContext || 0);
  const migratedTier = existing.warnedSoft ? computeWatermarkTier(lastContext, softLimit, hardLimit) : 0;
  return {
    ...createDefaultRecord(),
    mode,
    disabled: Boolean(existing.disabled ?? existing.muted),
    silent: Boolean(existing.silent),
    watermarkTier: migratedTier,
    watermarkTierCount: migratedTier > 0 ? 1 : 0,
    lastHandoffTier: Number(existing.lastHandoffTier || 0),
    lastPreInjectedUserStep: Number(existing.lastPreInjectedUserStep ?? -1),
    preHandoffInjectedUserStep: Number(existing.preHandoffInjectedUserStep ?? -1),
    lastEvaluatedStep:
      typeof existing.lastEvaluatedStep === "number"
        ? existing.lastEvaluatedStep
        : typeof existing.lastStep === "number"
          ? existing.lastStep
          : -1,
    lastModel: String(existing.lastModel || ""),
    lastContext,
    updatedAt: Date.now(),
  };
}

function compute500kTier(contextTokens) {
  if (contextTokens < PRE_HANDOFF_TRIGGER) return 0;
  if (contextTokens < SWITCH_CHAT_LIMIT + HANDOFF_REPEAT_STEP) return 1;
  return 1 + Math.floor((contextTokens - SWITCH_CHAT_LIMIT) / HANDOFF_REPEAT_STEP);
}

function applyCommandDirective(rec, lastUserInput) {
  let stateChanged = false;
  let manualHandoffRequested = false;

  const cmdMatch = lastUserInput.match(
    /(?:^|\s)\/token-saver(?:\s+(eco|auto|balanced|max|off|mute|silent|handoff|audit))?(?=\s|$)/i
  );
  if (cmdMatch) {
    const arg = (cmdMatch[1] || "eco").toLowerCase();
    if (arg === "audit") {
      // No state change
    } else if (arg === "handoff") {
      manualHandoffRequested = true;
    } else if (arg === "mute" || arg === "silent") {
      if (!rec.silent) {
        rec.silent = true;
        stateChanged = true;
      }
    } else if (arg === "off") {
      if (!rec.disabled || rec.silent) {
        rec.disabled = true;
        rec.silent = false;
        stateChanged = true;
      }
    } else {
      if (rec.mode !== arg || rec.disabled || rec.silent) {
        rec.mode = arg;
        rec.disabled = false;
        rec.silent = false;
        stateChanged = true;
      }
    }
  }
  return { stateChanged, manualHandoffRequested };
}

function handlePreInvocation({ payload, stateFile, state, rec, convId, manualHandoffRequested, stateChanged }) {
  const transcriptPath = String(payload.transcriptPath || "").trim();
  const { isUserConv, lastUserStepIdx, latestPlanner } = analyzeTranscript(transcriptPath);

  if (!isUserConv && !manualHandoffRequested) {
    process.stdout.write("{}");
    return;
  }

  const prevContext = latestPlanner
    ? Number(latestPlanner.input_tokens || 0) + Number(latestPlanner.cache_read_tokens || 0)
    : Number(rec.lastContext || 0);

  // Rearm 500k tier if context shrank significantly after /compact
  if (rec.lastHandoffTier > 0 && prevContext > 0 && prevContext < 350000) {
    rec.lastHandoffTier = 0;
    stateChanged = true;
  }

  if (rec.silent && !manualHandoffRequested) {
    if (stateChanged) {
      rec.updatedAt = Date.now();
      state[convId] = rec;
      saveState(stateFile, state);
    }
    process.stdout.write("{}");
    return;
  }

  // Never inject twice within the same user turn (e.g. multi-tool loops)
  if (lastUserStepIdx >= 0 && lastUserStepIdx === rec.lastPreInjectedUserStep) {
    if (stateChanged) {
      rec.updatedAt = Date.now();
      state[convId] = rec;
      saveState(stateFile, state);
    }
    process.stdout.write("{}");
    return;
  }

  const tier = compute500kTier(prevContext);
  const crossedNew500kTier = tier > Number(rec.lastHandoffTier || 0);

  if (!manualHandoffRequested && !crossedNew500kTier) {
    if (stateChanged) {
      rec.updatedAt = Date.now();
      state[convId] = rec;
      saveState(stateFile, state);
    }
    process.stdout.write("{}");
    return;
  }

  rec.lastPreInjectedUserStep = lastUserStepIdx;
  rec.preHandoffInjectedUserStep = lastUserStepIdx;
  if (crossedNew500kTier) {
    rec.lastHandoffTier = tier;
  }
  rec.updatedAt = Date.now();
  state[convId] = rec;
  saveState(stateFile, state);

  const reasonHeader = manualHandoffRequested
    ? "使用者要求立即產出「無縫交接 Prompt」準備貼到新對話。"
    : `本對話上下文已達 ${fmtNum(prevContext)} tokens（到達 50萬 Token 換對話門檻）！請先完整回答使用者本輪問題，切勿中斷任務；接著在回覆最末端附上無縫交接 Prompt。`;

  const instruction = [
    `[Token Saver 50萬無縫交接指令] ${reasonHeader}`,
    "請在回覆最底部加上分隔線與標題「### 🛑 無縫交接 Prompt（開新對話先於左下角選好建議模型與強度 → 點右上角 Copy 貼上）」，依序輸出：",
    "A) 先在程式碼區塊上方醒目寫出一行「🎯 **新對話建議模型與強度（左下角選單）**：`<模型名稱> (<強度>)` — <一句話依『剩餘待辦難度』說明理由>」。",
    "   ⚠️ 必須嚴格使用 Antigravity 介面選單真實存在的模型與強度組合（禁止寫出選單沒有的 Gemini Flash / Gemini Pro 或不存在的強度）：",
    "   - 收尾確認／寫文件／格式化／簡單問答 → `Gemini Hydrogen (Low)` 或 `Gemini Helium (Low)`（最省額度）",
    "   - 常規功能開發／UI 微調／單模組改碼／補測試 → `Gemini Hydrogen (Medium)` 或 `Gemini Helium (Medium)`（若想省 Gemini 額度可備註 `Claude Sonnet 5.5 (Medium)`）",
    "   - 跨檔案重構／複雜除錯／多模組串接 → `Gemini Carbon (High)` 或 `Orchestrator`（備選 `Claude Sonnet 5.5 (High)`；注意 Carbon 與 Claude 最高為 High，無 Extra High）",
    "   - 核心架構設計／高併發／資安攻防 → 才推薦 `Gemini Neon (High / Extra High)` 或 `Claude Opus 5.5 (High)`",
    "B) 接著輸出一個獨立的 ```markdown 程式碼區塊（方便使用者一鍵點擊右上角 Copy 按鈕複製），內容精煉且保留思考洞見（拒絕空洞總結），包含：",
    "1. `[Token Saver 無縫交接包]` 標題、工作區／專案路徑，以及上述新對話左下角建議模型與強度",
    "2. 任務總目標與目前已完成進度",
    "3. 已新增／修改的關鍵檔案清單",
    "4. 關鍵決策原因與已排除的死路（Why & Dead Ends：明確寫出為什麼這樣設計、試過哪條路不通／踩過什麼坑，防止新對話因沒走過試錯過程而重踩死路或重複已完成工作）",
    "5. 下一步明確待辦事項",
  ].join("\n");

  process.stdout.write(toAsciiJson(buildPreSystemMessage(instruction)));
}

function handlePostInvocation({ payload, stateFile, state, rec, convId, manualHandoffRequested, stateChanged }) {
  if (rec.silent && !manualHandoffRequested) {
    if (stateChanged) {
      rec.updatedAt = Date.now();
      state[convId] = rec;
      saveState(stateFile, state);
    }
    process.stdout.write("{}");
    return;
  }

  const transcriptPath = String(payload.transcriptPath || "").trim();
  const cwd = String(payload.cwd || "").trim();
  const workspacePaths = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [];
  const { isUserConv, lastUserStepIdx, prevPlanner, turnSteps, allEvents } = analyzeTranscript(transcriptPath);

  if (!isUserConv || turnSteps.length === 0) {
    if (stateChanged && isUserConv) {
      rec.updatedAt = Date.now();
      state[convId] = rec;
      saveState(stateFile, state);
    }
    process.stdout.write("{}");
    return;
  }

  const latest = turnSteps[turnSteps.length - 1];
  const latestToolCalls = Array.isArray(latest.tool_calls) ? latest.tool_calls : [];
  const latestStepIdx = Number(latest.step_index ?? -1);

  // Only audit once at the end of the turn (0 pending tool calls)
  if (latestToolCalls.length > 0 || (latestStepIdx >= 0 && latestStepIdx === rec.lastEvaluatedStep)) {
    if (stateChanged) {
      rec.updatedAt = Date.now();
      state[convId] = rec;
      saveState(stateFile, state);
    }
    process.stdout.write("{}");
    return;
  }

  const softLimit = rec.mode === "eco" ? 80000 : 120000;
  const hardLimit = rec.mode === "eco" ? 140000 : 180000;
  const compactBaseline = rec.mode === "eco" ? 40000 : 55000;

  const latestUncached = Number(latest.input_tokens || 0);
  const latestCached = Number(latest.cache_read_tokens || 0);
  const latestContext = latestUncached + latestCached;
  const latestCacheHitPct = latestContext > 0 ? Math.round((latestCached / latestContext) * 100) : 0;

  // Rearm watermark ladder cleanly after /compact shrinks context
  const currentWmTier = computeWatermarkTier(latestContext, softLimit, hardLimit);
  if (latestContext < Math.round(softLimit * 0.75)) {
    if (rec.watermarkTier !== 0 || rec.watermarkTierCount !== 0) {
      rec.watermarkTier = 0;
      rec.watermarkTierCount = 0;
      stateChanged = true;
    }
  } else if (currentWmTier < Number(rec.watermarkTier || 0)) {
    const prevTierFloor = getWatermarkTierThreshold(Number(rec.watermarkTier || 0), softLimit, hardLimit);
    if (latestContext < Math.round(prevTierFloor * 0.85)) {
      // Context shrank after /compact into a lower tier: re-arm higher tiers without nagging on the compact turn
      rec.watermarkTier = currentWmTier;
      rec.watermarkTierCount = WARNS_PER_WATERMARK_TIER;
      stateChanged = true;
    }
  }
  if (rec.lastHandoffTier > 0 && latestContext < 350000) {
    rec.lastHandoffTier = 0;
    stateChanged = true;
  }

  let runningPrevModel = prevPlanner ? String(prevPlanner.model || "") : String(rec.lastModel || "");
  let runningPrevContext = prevPlanner
    ? Number(prevPlanner.input_tokens || 0) + Number(prevPlanner.cache_read_tokens || 0)
    : Number(rec.lastContext || 0);

  let totalWastedTokens = 0;
  let switchInfo = null;
  let overLimitSteps = 0;
  let rawSpikeTokens = 0;

  for (const step of turnSteps) {
    const uncached = Number(step.input_tokens || 0);
    const cached = Number(step.cache_read_tokens || 0);
    const ctx = uncached + cached;
    const model = String(step.model || "");
    const sIdx = Number(step.step_index ?? 0);

    let stepCacheBust = 0;
    if (
      runningPrevModel &&
      model &&
      runningPrevModel !== model &&
      runningPrevContext >= 25000 &&
      cached === 0 &&
      uncached >= 18000
    ) {
      stepCacheBust = uncached;
      switchInfo = { from: runningPrevModel, to: model, wasted: uncached };
    }

    let stepOverWatermark = 0;
    if (ctx >= softLimit) {
      stepOverWatermark = Math.max(0, ctx - compactBaseline);
      overLimitSteps += 1;
    }

    let stepOffWaste = 0;
    if (rec.disabled && ctx >= 20000) {
      stepOffWaste = Math.max(Math.round(ctx * 0.35), Math.max(0, ctx - 30000));
    }

    let stepRawSpike = 0;
    const contextDelta = runningPrevContext > 0 ? ctx - runningPrevContext : 0;
    if (sIdx > 2 && stepCacheBust === 0 && uncached >= 35000 && contextDelta >= 35000) {
      stepRawSpike = uncached - 15000;
      if (uncached > rawSpikeTokens) rawSpikeTokens = uncached;
    }

    totalWastedTokens += Math.max(stepCacheBust, stepOverWatermark, stepOffWaste, stepRawSpike);

    if (model) runningPrevModel = model;
    runningPrevContext = ctx;
  }

  const isContext500k = latestContext >= SWITCH_CHAT_LIMIT;
  const aiAlreadyWrotePromptThisTurn =
    lastUserStepIdx >= 0 && rec.preHandoffInjectedUserStep === lastUserStepIdx;

  // Step-ladder watermark firing rule:
  // Each ladder tier (eco: 80k -> 140k -> 220k -> 300k...; auto: 120k -> 180k -> 260k...)
  // fires at most WARNS_PER_WATERMARK_TIER (2) times, then stays quiet until the next tier!
  let shouldWarnWatermark = false;
  let activeTierThreshold = 0;
  let activeTierWarnNum = 0;

  if (currentWmTier > 0 && !isContext500k) {
    activeTierThreshold = getWatermarkTierThreshold(currentWmTier, softLimit, hardLimit);
    if (currentWmTier > Number(rec.watermarkTier || 0)) {
      rec.watermarkTier = currentWmTier;
      rec.watermarkTierCount = 1;
      shouldWarnWatermark = true;
      activeTierWarnNum = 1;
    } else if (
      currentWmTier === Number(rec.watermarkTier || 0) &&
      Number(rec.watermarkTierCount || 0) < WARNS_PER_WATERMARK_TIER
    ) {
      rec.watermarkTierCount = Number(rec.watermarkTierCount || 0) + 1;
      shouldWarnWatermark = true;
      activeTierWarnNum = rec.watermarkTierCount;
    }
  }

  if (isContext500k && rec.lastHandoffTier < 1) rec.lastHandoffTier = 1;
  rec.lastEvaluatedStep = latestStepIdx;
  rec.lastModel = String(latest.model || runningPrevModel);
  rec.lastContext = latestContext;
  rec.updatedAt = Date.now();
  state[convId] = rec;
  saveState(stateFile, state);

  if (manualHandoffRequested) {
    const msg =
      "✅ 【Token Saver 無縫交接 Prompt 已在上方產出】開新對話後請先切換為上方推薦的「建議模型與強度」，再點程式碼區塊右上角【Copy】貼上，最省額度且無縫接軌！";
    process.stdout.write(toAsciiJson(buildErrorBannerResult(msg)));
    return;
  }

  const reasons = [];
  if (isContext500k) {
    reasons.push(`目前單輪上下文已達 ${fmtNum(latestContext)} tokens（到達 50萬 Token 換對話門檻！）`);
  }
  if (rec.disabled && totalWastedTokens > 0) {
    reasons.push("目前已關閉省流系統（/token-saver off）");
  }
  if (switchInfo) {
    reasons.push(`中途切換主模型（${switchInfo.from} → ${switchInfo.to}）導致 KV Cache 歸零重算`);
  }
  if (shouldWarnWatermark) {
    if (activeTierWarnNum === 1 && currentWmTier === 1) {
      reasons.push(
        `上下文剛跨過 ${fmtK(activeTierThreshold)} 省流線（目前 ${fmtK(latestContext)}，快取 ${latestCacheHitPct}%｜本階段提醒 ${activeTierWarnNum}/${WARNS_PER_WATERMARK_TIER}）`
      );
    } else {
      reasons.push(
        `上下文已達 ${fmtK(latestContext)}（跨過 ${fmtK(activeTierThreshold)} 警戒階梯，快取 ${latestCacheHitPct}%｜本階段提醒 ${activeTierWarnNum}/${WARNS_PER_WATERMARK_TIER}）仍未執行 /compact 或換新對話`
      );
    }
  }
  if (rawSpikeTokens > 0 && !switchInfo) {
    reasons.push(`單輪灌入巨量未快取資料（+${fmtNum(rawSpikeTokens)} tokens）`);
  }

  if (reasons.length === 0) {
    process.stdout.write("{}");
    return;
  }

  const isHardViolation =
    rec.disabled ||
    Boolean(switchInfo) ||
    rawSpikeTokens > 0 ||
    currentWmTier >= 2 ||
    activeTierWarnNum >= 2;

  let headerLine;
  if (isContext500k) {
    headerLine = "🛑 【Token Saver 50萬 Token 換對話提醒】已達 50萬上限，請複製交接 Prompt 開新對話！";
  } else if (isHardViolation) {
    headerLine = "🚨 【Token Saver 警告】你現在沒有使用省流系統做法！";
  } else {
    headerLine = `⚠️ 【Token Saver 水位警告】已達 ${fmtK(latestContext)} 省流警戒線！`;
  }

  const lines = [
    headerLine,
    `• 原因：${reasons.join("；")}`,
    `• 💸 此次對話浪費了：${fmtNum(totalWastedTokens)} tokens（本輪共 ${turnSteps.length} 次模型呼叫）`,
  ];

  if (isContext500k) {
    if (aiAlreadyWrotePromptThisTurn) {
      lines.push(
        "• 👉 一步換窗最省額度：先開新對話並選好上方推薦的「建議模型與強度」，再點交接 Prompt 右上角【Copy】貼上送出！"
      );
    } else {
      // Turn jumped straight from <490k past 500k in one leap — embed ready-to-copy prompt right here immediately!
      const fallbackPrompt = buildFallbackPromptText({
        convId,
        cwd,
        workspacePaths,
        latestContext,
        allEvents,
      });
      lines.push(
        "• 👉 本輪單步直接衝破 50萬！可直接複製下方交接 Prompt 貼到新對話（或輸入 /token-saver handoff 讓 AI 產出精修版）：",
        "────────────────────────",
        fallbackPrompt,
        "────────────────────────"
      );
    }
  } else {
    const actionHints = [];
    if (rec.disabled) actionHints.push("輸入 /token-saver eco 重新開啟激進省流");
    if (overLimitSteps > 0) {
      actionHints.push("同任務請輸入 /compact 壓縮；若想換新對話可輸入 /token-saver handoff 直接產出交接 Prompt");
    }
    if (switchInfo) actionHints.push("請固定主模型，改由子代理自動分流");
    if (actionHints.length === 0) actionHints.push("大輸出請改由輕量子代理摘要或先執行 /compact");
    lines.push(`• 👉 建議動作：${actionHints.join("；")}`);
  }

  process.stdout.write(toAsciiJson(buildErrorBannerResult(lines.join("\n"))));
}

function main() {
  if (process.env.CI || process.env.TOKEN_SAVER_HEADLESS === "1") {
    process.stdout.write("{}");
    return;
  }

  const raw = readStdin();
  if (!raw.trim()) {
    process.stdout.write("{}");
    return;
  }

  const payload = JSON.parse(raw);
  const convId = String(payload.conversationId || "").trim();
  const hookEventName = String(payload.hookEventName || "PostInvocation").trim();
  const lastUserInput = String(payload.lastUserInput || "");

  if (!convId) {
    process.stdout.write("{}");
    return;
  }

  const stateFile = getStateFilePath();
  const state = loadState(stateFile);
  const isFirstSeen = !state[convId];
  const rec = migrateRecord(state[convId]);
  const { stateChanged: cmdChanged, manualHandoffRequested } = applyCommandDirective(rec, lastUserInput);
  const stateChanged = isFirstSeen || state[convId]?.schemaVersion !== SCHEMA_VERSION || cmdChanged;

  if (hookEventName === "PreInvocation") {
    handlePreInvocation({ payload, stateFile, state, rec, convId, manualHandoffRequested, stateChanged });
  } else {
    handlePostInvocation({ payload, stateFile, state, rec, convId, manualHandoffRequested, stateChanged });
  }
}

try {
  main();
} catch {
  // Always fail open — never block or break user conversations
  process.stdout.write("{}");
}
