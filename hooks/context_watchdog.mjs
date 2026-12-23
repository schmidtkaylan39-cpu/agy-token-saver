#!/usr/bin/env node
/**
 * Token Saver — Zero-Token Context Watermark & KV Cache Watchdog (PreInvocation Hook)
 *
 * Reads the tail of the current conversation's transcript.jsonl (~<5ms), checks real
 * measured prompt size (input_tokens + cache_read_tokens) and mid-session KV cache busts,
 * and surfaces a one-time inline user_markdown tip while sending 0 tokens to the model
 * (systemMessage: ""). Always fails open with {}.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TAIL_BYTES = 262144; // 256 KB tail is plenty for the last 2+ PLANNER_RESPONSE steps
const MAX_STATE_ENTRIES = 60;
const STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function getStateFilePath() {
  const baseDir = process.env.PLUGIN_DATA
    ? path.resolve(process.env.PLUGIN_DATA)
    : path.join(os.tmpdir(), "agy-token-saver-watchdog");
  try {
    fs.mkdirSync(baseDir, { recursive: true });
  } catch {
    // Best-effort; fallback handled on write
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
    // Non-fatal; never break hook execution
  }
}

function readLastPlannerSteps(transcriptPath, maxCount = 2) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return [];
  const stat = fs.statSync(transcriptPath);
  if (stat.size <= 0) return [];

  const readSize = Math.min(stat.size, TAIL_BYTES);
  const start = stat.size - readSize;
  const buf = Buffer.alloc(readSize);
  const fd = fs.openSync(transcriptPath, "r");
  try {
    fs.readSync(fd, buf, 0, readSize, start);
  } finally {
    fs.closeSync(fd);
  }

  const text = buf.toString("utf8");
  const lines = text.split(/\r?\n/);
  // If we started mid-file, line[0] may be partial — skip it safely
  const minIdx = start > 0 ? 1 : 0;
  const results = [];

  for (let i = lines.length - 1; i >= minIdx && results.length < maxCount; i--) {
    const line = lines[i].trim();
    if (!line || !line.includes('"PLANNER_RESPONSE"')) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && obj.type === "PLANNER_RESPONSE") {
        results.push(obj);
      }
    } catch {
      // Ignore partial or malformed line
    }
  }
  return results; // newest first: [latest, previous]
}

function fmtK(tokens) {
  return `${Math.round(tokens / 1000)}k`;
}

function buildUserMarkdownResult(markdown) {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: "",
          metadata: {
            user_markdown: markdown,
          },
        },
      },
    ],
  };
}

function main() {
  const raw = readStdin();
  if (!raw.trim()) {
    process.stdout.write("{}");
    return;
  }

  const payload = JSON.parse(raw);
  const convId = String(payload.conversationId || "").trim();
  const transcriptPath = String(payload.transcriptPath || "").trim();
  const invocationNum = Number(payload.invocationNum || 0);
  const lastUserInput = String(payload.lastUserInput || "");

  if (!convId) {
    process.stdout.write("{}");
    return;
  }

  const stateFile = getStateFilePath();
  const state = loadState(stateFile);
  const rec = state[convId] || {
    mode: "auto",
    muted: false,
    warnedSoft: false,
    warnedHard: false,
    lastCacheDropStep: -1,
    updatedAt: Date.now(),
  };

  // Honor explicit /token-saver mode directives from user input
  let stateChanged = false;
  const modeMatch = lastUserInput.match(/\/token-saver(?:\s+(auto|eco|balanced|max|off))?/i);
  if (modeMatch) {
    const arg = (modeMatch[1] || "auto").toLowerCase();
    if (arg === "off") {
      if (!rec.muted) {
        rec.muted = true;
        stateChanged = true;
      }
    } else {
      if (rec.muted || rec.mode !== arg) {
        rec.muted = false;
        rec.mode = arg;
        stateChanged = true;
      }
    }
  }

  if (rec.muted) {
    if (stateChanged) {
      rec.updatedAt = Date.now();
      state[convId] = rec;
      saveState(stateFile, state);
    }
    process.stdout.write("{}");
    return;
  }

  // Fast exit on cold start Turn 1
  if (invocationNum > 0 && invocationNum <= 1) {
    if (stateChanged) {
      rec.updatedAt = Date.now();
      state[convId] = rec;
      saveState(stateFile, state);
    }
    process.stdout.write("{}");
    return;
  }

  const recent = readLastPlannerSteps(transcriptPath, 2);
  if (recent.length === 0) {
    if (stateChanged) {
      rec.updatedAt = Date.now();
      state[convId] = rec;
      saveState(stateFile, state);
    }
    process.stdout.write("{}");
    return;
  }

  const latest = recent[0];
  const prev = recent[1] || null;

  const uncached = Number(latest.input_tokens || 0);
  const cached = Number(latest.cache_read_tokens || 0);
  const contextTokens = uncached + cached;
  const cacheHitPct = contextTokens > 0 ? Math.round((cached / contextTokens) * 100) : 0;
  const stepIdx = Number(latest.step_index ?? -1);

  const softLimit = rec.mode === "eco" ? 80000 : 120000;
  const hardLimit = rec.mode === "eco" ? 140000 : 180000;

  // Rearm thresholds cleanly if context shrank significantly (e.g. after /compact)
  if (rec.warnedSoft && contextTokens < Math.round(softLimit * 0.65)) {
    rec.warnedSoft = false;
    stateChanged = true;
  }
  if (rec.warnedHard && contextTokens < Math.round(hardLimit * 0.6)) {
    rec.warnedHard = false;
    stateChanged = true;
  }

  const notices = [];

  // 1. Mid-session model switch that dropped KV cache on a warm session (>= 25k)
  if (prev) {
    const prevModel = String(prev.model || "");
    const currModel = String(latest.model || "");
    const prevContext = Number(prev.input_tokens || 0) + Number(prev.cache_read_tokens || 0);
    if (
      prevModel &&
      currModel &&
      prevModel !== currModel &&
      prevContext >= 25000 &&
      cached === 0 &&
      uncached >= 20000 &&
      rec.lastCacheDropStep !== stepIdx
    ) {
      rec.lastCacheDropStep = stepIdx;
      stateChanged = true;
      notices.push(
        `⚠️ **Token Saver 快取警示**：偵測到會話中途切換模型（\`${prevModel}\` → \`${currModel}\`）造成 **KV Cache 歸零**，重算了約 **${fmtK(uncached)}** 未快取輸入。建議溫熱會話保持原主模型，靠子代理分流最省流。`
      );
    }
  }

  // 2. Context watermark alerts (hard supersedes soft on the same turn)
  if (contextTokens >= hardLimit && !rec.warnedHard) {
    rec.warnedHard = true;
    rec.warnedSoft = true;
    stateChanged = true;
    notices.push(
      `⚡ **Token Saver 高水位提醒**（0 Token 提示）：目前上下文已達 **${fmtK(contextTokens)} tokens**（快取命中 ${cacheHitPct}%）。強烈建議執行 \`/compact\` 或換主題時開新對話，可立刻省下 35–55% 後續輸入。`
    );
  } else if (contextTokens >= softLimit && !rec.warnedSoft) {
    rec.warnedSoft = true;
    stateChanged = true;
    notices.push(
      `💡 **Token Saver 水位提醒**（0 Token 提示）：目前上下文已達 **${fmtK(contextTokens)} tokens**（快取命中 ${cacheHitPct}%）。階段告一段落時可執行 \`/compact\`；若要切換無關新主題，開新對話最省流。`
    );
  }

  if (stateChanged) {
    rec.updatedAt = Date.now();
    state[convId] = rec;
    saveState(stateFile, state);
  }

  if (notices.length > 0) {
    process.stdout.write(JSON.stringify(buildUserMarkdownResult(notices.join("\n\n"))));
  } else {
    process.stdout.write("{}");
  }
}

try {
  main();
} catch {
  // Always fail open — never block or break user conversations
  process.stdout.write("{}");
}
