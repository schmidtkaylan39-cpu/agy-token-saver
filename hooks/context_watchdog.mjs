#!/usr/bin/env node
/**
 * Token Saver v1.5 — Zero-Model-Token Waste Auditor, 500k Switch-Chat Alarm,
 * Standalone UI Alert Banner & Desktop Popup (PostInvocation Hook)
 *
 * Fires after each model step; acts only on the final step of a real user turn (0 tool_calls).
 * - Calculates exact wasted tokens in the turn from transcript.jsonl (mid-session model-switch
 *   KV cache busts, uncompacted excess context above eco 80k / auto 120k, /token-saver off, or
 *   giant raw dumps).
 * - Triggers a mandatory 500,000-token (50萬 Token) Switch-Conversation Alarm when single-turn
 *   context >= 500k (or a milestone reminder every 500k cumulative uncached+output tokens).
 * - Renders a standalone native ERROR_MESSAGE alert card in Antigravity UI (0 model tokens,
 *   never mixed into AI reply text) + spawns a non-blocking topmost OS popup dialog.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_SCAN_BYTES = 4 * 1024 * 1024; // 4 MB covers 300+ turns of compact transcript.jsonl in <4ms
const MAX_STATE_ENTRIES = 60;
const STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SCHEMA_VERSION = 3;
const POPUP_TIMEOUT_SEC = 18;
const SWITCH_CHAT_LIMIT = 500000; // 50萬 Token 換對話上限
const POPUP_LADDER_STEP = 60000;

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

function getStateFilePath() {
  const baseDir = process.env.PLUGIN_DATA
    ? path.resolve(process.env.PLUGIN_DATA)
    : path.join(os.tmpdir(), "agy-token-saver-watchdog");
  try {
    fs.mkdirSync(baseDir, { recursive: true });
  } catch {
    // Best-effort
  }
  return path.join(baseDir, "watchdog-state.json");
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

function analyzeTranscript(transcriptPath) {
  const empty = {
    isUserConv: false,
    prevPlanner: null,
    turnSteps: [],
    cumRealTokens: 0,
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
    // Also peek first 16 KB if file exceeded 4 MB so step 0 USER_INPUT is never missed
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
  let cumRealTokens = 0;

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
        cumRealTokens += Number(obj.input_tokens || 0) + Number(obj.output_tokens || 0);
        events.push(obj);
      }
    } catch {
      // Ignore partial line
    }
  }

  let lastUserIdx = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === "USER_INPUT") {
      lastUserIdx = i;
      break;
    }
  }

  if (lastUserIdx === -1) {
    const planners = events.filter((e) => e.type === "PLANNER_RESPONSE");
    return {
      isUserConv,
      prevPlanner: planners.length >= 2 ? planners[planners.length - 2] : null,
      turnSteps: planners.length >= 1 ? [planners[planners.length - 1]] : [],
      cumRealTokens,
    };
  }

  let prevPlanner = null;
  for (let i = lastUserIdx - 1; i >= 0; i--) {
    if (events[i].type === "PLANNER_RESPONSE") {
      prevPlanner = events[i];
      break;
    }
  }

  const turnSteps = [];
  for (let i = lastUserIdx + 1; i < events.length; i++) {
    if (events[i].type === "PLANNER_RESPONSE") {
      turnSteps.push(events[i]);
    }
  }

  return { isUserConv, prevPlanner, turnSteps, cumRealTokens };
}

function fmtK(tokens) {
  return `${Math.round(tokens / 1000)}k`;
}

function fmtNum(tokens) {
  return Math.round(tokens).toLocaleString("en-US");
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

function spawnDesktopPopup(title, message, urgent = false) {
  if (process.env.TOKEN_SAVER_NO_POPUP === "1" || process.env.CI) return;
  const timeout = urgent ? 0 : POPUP_TIMEOUT_SEC; // urgent 500k alarm stays up until dismissed (0 = no auto-close on Win)
  try {
    if (process.platform === "win32") {
      const titleB64 = Buffer.from(title, "utf8").toString("base64");
      const msgB64 = Buffer.from(message, "utf8").toString("base64");
      // 4112 = 16 (Critical Stop Icon) + 4096 (SystemModal TopMost); 4144 = 48 (Warning Icon) + 4096
      const flags = urgent ? 4112 : 4144;
      const winTimeout = urgent ? 45 : timeout;
      const psCode =
        `$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${titleB64}'));` +
        `$m=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${msgB64}'));` +
        `(New-Object -ComObject WScript.Shell).Popup($m,${winTimeout},$t,${flags})|Out-Null`;
      const encoded = Buffer.from(psCode, "utf16le").toString("base64");
      const child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-ExecutionPolicy",
          "Bypass",
          "-EncodedCommand",
          encoded,
        ],
        { detached: true, stdio: "ignore", windowsHide: true }
      );
      child.unref();
    } else if (process.platform === "darwin") {
      const giveUp = urgent ? 45 : POPUP_TIMEOUT_SEC;
      const appleScript =
        "on run argv\n" +
        '  try\n    display notification (item 2 of argv) with title (item 1 of argv) sound name "Basso"\n  end try\n' +
        `  display alert (item 1 of argv) message (item 2 of argv) as critical giving up after ${giveUp}\n` +
        "end run";
      const child = spawn("osascript", ["-e", appleScript, title, message], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
    } else if (process.platform === "linux" && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
      const giveUp = urgent ? 45 : POPUP_TIMEOUT_SEC;
      const shCmd =
        `zenity --warning --no-markup --timeout=${giveUp} --title="$1" --text="$2" >/dev/null 2>&1 || ` +
        `notify-send -u critical "$1" "$2" >/dev/null 2>&1`;
      const child = spawn("sh", ["-c", shCmd, "--", title, message], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
    }
  } catch {
    // Fail silently on headless environments
  }
}

function createDefaultRecord() {
  return {
    schemaVersion: SCHEMA_VERSION,
    mode: "eco", // Aggressive eco mode by default
    disabled: false, // /token-saver off -> warns every turn with wasted tokens
    silent: false, // /token-saver mute -> total silence
    popupEnabled: true, // /token-saver popup-off / popup-on
    popupAlways: false, // /token-saver popup-always -> OS popup every single turn over limit
    warnedSoft: false,
    warnedHard: false,
    lastPopupTier: 0,
    lastReal500kTier: null, // initialized smoothly on existing sessions
    lastEvaluatedStep: -1,
    lastModel: "",
    lastContext: 0,
    updatedAt: Date.now(),
  };
}

function migrateRecord(existing) {
  if (!existing || typeof existing !== "object") return createDefaultRecord();
  if (existing.schemaVersion === SCHEMA_VERSION) return existing;
  return {
    ...createDefaultRecord(),
    mode: existing.schemaVersion === 2 && existing.mode ? existing.mode : "eco",
    disabled: Boolean(existing.disabled ?? existing.muted),
    silent: Boolean(existing.silent),
    popupEnabled: existing.popupEnabled !== undefined ? Boolean(existing.popupEnabled) : true,
    warnedSoft: Boolean(existing.warnedSoft),
    warnedHard: Boolean(existing.warnedHard),
    lastEvaluatedStep:
      typeof existing.lastEvaluatedStep === "number"
        ? existing.lastEvaluatedStep
        : typeof existing.lastStep === "number"
          ? existing.lastStep
          : -1,
    lastModel: String(existing.lastModel || ""),
    lastContext: Number(existing.lastContext || 0),
    updatedAt: Date.now(),
  };
}

function computeWatermarkPopupTier(contextTokens, softLimit, hardLimit) {
  if (contextTokens < softLimit) return 0;
  if (contextTokens < hardLimit) return 1;
  return 2 + Math.floor((contextTokens - hardLimit) / POPUP_LADDER_STEP);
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
  const transcriptPath = String(payload.transcriptPath || "").trim();
  const lastUserInput = String(payload.lastUserInput || "");

  if (!convId) {
    process.stdout.write("{}");
    return;
  }

  const stateFile = getStateFilePath();
  const state = loadState(stateFile);
  const isFirstSeen = !state[convId];
  const rec = migrateRecord(state[convId]);
  let stateChanged = isFirstSeen || state[convId]?.schemaVersion !== SCHEMA_VERSION;

  // Strict standalone `/token-saver [arg]` command parsing (never matches file paths)
  const cmdMatch = lastUserInput.match(
    /(?:^|\s)\/token-saver(?:\s+(eco|auto|balanced|max|off|mute|silent|popup-off|popup-on|popup-always|audit))?(?=\s|$)/i
  );
  if (cmdMatch) {
    const arg = (cmdMatch[1] || "eco").toLowerCase();
    if (arg === "audit") {
      // No state change
    } else if (arg === "mute" || arg === "silent") {
      if (!rec.silent) {
        rec.silent = true;
        stateChanged = true;
      }
    } else if (arg === "popup-off") {
      if (rec.popupEnabled) {
        rec.popupEnabled = false;
        rec.popupAlways = false;
        stateChanged = true;
      }
    } else if (arg === "popup-on") {
      if (!rec.popupEnabled || rec.popupAlways || rec.silent) {
        rec.popupEnabled = true;
        rec.popupAlways = false;
        rec.silent = false;
        stateChanged = true;
      }
    } else if (arg === "popup-always") {
      if (!rec.popupEnabled || !rec.popupAlways || rec.silent) {
        rec.popupEnabled = true;
        rec.popupAlways = true;
        rec.silent = false;
        stateChanged = true;
      }
    } else if (arg === "off") {
      if (!rec.disabled || rec.silent) {
        rec.disabled = true;
        rec.silent = false;
        stateChanged = true;
      }
    } else {
      // eco | auto | balanced | max
      if (rec.mode !== arg || rec.disabled || rec.silent) {
        rec.mode = arg;
        rec.disabled = false;
        rec.silent = false;
        stateChanged = true;
      }
    }
  }

  if (rec.silent) {
    if (stateChanged) {
      rec.updatedAt = Date.now();
      state[convId] = rec;
      saveState(stateFile, state);
    }
    process.stdout.write("{}");
    return;
  }

  const { isUserConv, prevPlanner, turnSteps, cumRealTokens } = analyzeTranscript(transcriptPath);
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

  // Wait until the final response of the turn (0 pending tool calls) so we audit the whole turn once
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

  // Rearm watermark & popup tiers cleanly after /compact shrinks context
  if (latestContext < Math.round(softLimit * 0.75)) {
    if (rec.warnedSoft || rec.warnedHard || rec.lastPopupTier > 0) {
      rec.warnedSoft = false;
      rec.warnedHard = false;
      rec.lastPopupTier = 0;
      stateChanged = true;
    }
  } else if (rec.warnedHard && latestContext < Math.round(hardLimit * 0.75)) {
    rec.warnedHard = false;
    rec.lastPopupTier = Math.min(rec.lastPopupTier, 1);
    stateChanged = true;
  }

  // Audit every PLANNER_RESPONSE step in this turn without double-counting
  let runningPrevModel = prevPlanner
    ? String(prevPlanner.model || "")
    : String(rec.lastModel || "");
  let runningPrevContext = prevPlanner
    ? Number(prevPlanner.input_tokens || 0) + Number(prevPlanner.cache_read_tokens || 0)
    : Number(rec.lastContext || 0);

  let totalWastedTokens = 0;
  let switchInfo = null;
  let overLimitSteps = 0;
  let rawSpikeTokens = 0;
  let turnRealTokens = 0;

  for (const step of turnSteps) {
    const uncached = Number(step.input_tokens || 0);
    const cached = Number(step.cache_read_tokens || 0);
    const out = Number(step.output_tokens || 0);
    const ctx = uncached + cached;
    const model = String(step.model || "");
    const sIdx = Number(step.step_index ?? 0);
    turnRealTokens += uncached + out;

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

  // Check 500,000-token (50萬) thresholds:
  // 1) Single-turn context >= 500,000 -> mandatory switch-conversation alarm every turn
  // 2) Cumulative real uncached+output tokens crossed a new 500,000 milestone (50萬, 100萬...)
  const isContext500k = latestContext >= SWITCH_CHAT_LIMIT;
  const priorRealTokens = Math.max(0, cumRealTokens - turnRealTokens);
  const currentReal500kTier = Math.floor(cumRealTokens / SWITCH_CHAT_LIMIT);
  const baselineReal500kTier =
    rec.lastReal500kTier !== null && rec.lastReal500kTier !== undefined
      ? Number(rec.lastReal500kTier)
      : Math.floor(priorRealTokens / SWITCH_CHAT_LIMIT);
  const crossedReal500k = currentReal500kTier > baselineReal500kTier;

  const wasAlreadyWarnedSoft = rec.warnedSoft;
  const currentPopupTier = computeWatermarkPopupTier(latestContext, softLimit, hardLimit);
  const escalatedPopupTier = currentPopupTier > Number(rec.lastPopupTier || 0);

  if (latestContext >= softLimit) rec.warnedSoft = true;
  if (latestContext >= hardLimit) rec.warnedHard = true;
  if (currentPopupTier > Number(rec.lastPopupTier || 0)) rec.lastPopupTier = currentPopupTier;
  rec.lastReal500kTier = Math.max(baselineReal500kTier, currentReal500kTier);
  rec.lastEvaluatedStep = latestStepIdx;
  rec.lastModel = String(latest.model || runningPrevModel);
  rec.lastContext = latestContext;
  rec.updatedAt = Date.now();
  state[convId] = rec;
  saveState(stateFile, state);

  // Assemble clear, unmissable alert lines
  const reasons = [];
  if (isContext500k) {
    reasons.push(
      `目前對話上下文已達 ${fmtNum(latestContext)} tokens（突破 50萬 Token 強制換對話上限！）`
    );
  } else if (crossedReal500k) {
    reasons.push(
      `本對話累計實質消耗（未快取輸入＋輸出）已滿 ${currentReal500kTier * 50}萬（${fmtNum(cumRealTokens)} tokens）換窗提醒線`
    );
  }
  if (rec.disabled && totalWastedTokens > 0) {
    reasons.push("目前已關閉省流系統（/token-saver off）");
  }
  if (switchInfo) {
    reasons.push(`中途切換主模型（${switchInfo.from} → ${switchInfo.to}）導致 KV Cache 歸零重算`);
  }
  if (overLimitSteps > 0 && !isContext500k) {
    if (wasAlreadyWarnedSoft || latestContext >= hardLimit) {
      reasons.push(
        `上下文已達 ${fmtK(latestContext)}（超過 ${fmtK(softLimit)} 省流線，快取 ${latestCacheHitPct}%）仍未按 /compact 或換窗`
      );
    } else {
      reasons.push(
        `上下文剛跨過 ${fmtK(softLimit)} 激進省流線（目前 ${fmtK(latestContext)}，快取 ${latestCacheHitPct}%）`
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
    rec.disabled || Boolean(switchInfo) || wasAlreadyWarnedSoft || latestContext >= hardLimit || rawSpikeTokens > 0;

  let headerLine;
  let popupTitle;
  if (isContext500k) {
    headerLine = "🛑 【Token Saver 50萬 Token 換對話警報】已達 50萬上限，請立即換新對話！";
    popupTitle = "🛑 50萬 Token 強制換對話警報";
  } else if (crossedReal500k && totalWastedTokens === 0) {
    headerLine = `🔔 【Token Saver 50萬 Token 換對話提醒】本對話累計消耗已達 ${currentReal500kTier * 50}萬 tokens！`;
    popupTitle = "🔔 Token Saver 50萬 Token 換對話提醒";
  } else if (isHardViolation) {
    headerLine = "🚨 【Token Saver 警告】你現在沒有使用省流系統做法！";
    popupTitle = "🚨 Token Saver 省流警告";
  } else {
    headerLine = `⚠️ 【Token Saver 水位警告】已達 ${fmtK(latestContext)} 省流警戒線！`;
    popupTitle = "⚠️ Token Saver 水位提醒";
  }

  const actionHints = [];
  if (isContext500k) {
    actionHints.push(
      "Antigravity 安全限制無法自動幫你切視窗，請立即點左上角開新對話（可先跟 AI 說「給我 5 行交接摘要」）"
    );
  } else {
    if (rec.disabled) actionHints.push("輸入 /token-saver eco 重新開啟激進省流");
    if (overLimitSteps > 0) actionHints.push("請立即輸入 /compact 壓縮上下文，或換主題開新對話");
    if (crossedReal500k) actionHints.push("對話已長，當前階段告一段落建議開新對話交接");
    if (switchInfo) actionHints.push("請固定主模型，改由子代理自動分流");
  }
  if (actionHints.length === 0) actionHints.push("大輸出請改由輕量子代理摘要或先執行 /compact");

  const lines = [headerLine, `• 原因：${reasons.join("；")}`];
  if (totalWastedTokens > 0) {
    lines.push(
      `• 💸 此次對話浪費了：${fmtNum(totalWastedTokens)} tokens（本輪共 ${turnSteps.length} 次模型呼叫）`
    );
  } else {
    lines.push(`• 📊 目前單輪上下文：${fmtNum(latestContext)} tokens｜本對話累計實質消耗：${fmtNum(cumRealTokens)} tokens`);
  }
  lines.push(`• 👉 建議動作：${actionHints.join("；")}`);
  const alertMessage = lines.join("\n");

  const shouldPopup =
    rec.popupEnabled &&
    (isContext500k ||
      crossedReal500k ||
      rec.disabled ||
      Boolean(switchInfo) ||
      rawSpikeTokens > 0 ||
      escalatedPopupTier ||
      rec.popupAlways);

  if (shouldPopup) {
    spawnDesktopPopup(popupTitle, alertMessage, isContext500k);
  }

  process.stdout.write(toAsciiJson(buildErrorBannerResult(alertMessage)));
}

try {
  main();
} catch {
  // Always fail open — never block or break user conversations
  process.stdout.write("{}");
}
