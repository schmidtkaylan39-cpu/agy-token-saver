#!/usr/bin/env node
/**
 * Token Saver — Context Watermark & KV Cache Watchdog (PreInvocation Hook)
 *
 * Reads the tail of the current conversation's transcript.jsonl (~<5ms), checks real
 * measured prompt size (input_tokens + cache_read_tokens) and mid-session KV cache busts,
 * and injects a one-time short system notice (~60 tokens only when a threshold is crossed;
 * silent otherwise). Always fails open with {}.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TAIL_BYTES = 262144; // 256 KB tail is plenty for the latest PLANNER_RESPONSE step
const MAX_STATE_ENTRIES = 60;
const STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CACHE_DROP_COOLDOWN_STEPS = 12;
const MAX_CACHE_DROP_WARNS = 2;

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

// NOTE: metadata.user_markdown (string) makes Antigravity LS panic
// ("type mismatch: cannot convert string to message"), so the notice is sent as a
// compact one-time system message (~35-45 tokens) that the model relays in one line.
function buildNoticeResult(markdown) {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: `[Token Saver — prepend this 1-line tip verbatim, then reply normally]\n${markdown}`,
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
    lastUltraTier: 0,
    lastStep: null,
    lastModel: "",
    lastContext: 0,
    lastCacheDropStep: -1,
    cacheDropWarnCount: 0,
    updatedAt: Date.now(),
  };

  // Honor explicit /token-saver mode directives from user input
  let stateChanged = false;
  // Strict: only a standalone `/token-saver [mode]` command; pasted paths never match.
  const modeMatch = lastUserInput.match(/(?:^|\s)\/token-saver(?:\s+(auto|eco|balanced|max|off|audit))?(?=\s|$)/i);
  if (modeMatch && (modeMatch[1] || "").toLowerCase() !== "audit") {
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

  const recent = readLastPlannerSteps(transcriptPath, 1);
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

  const uncached = Number(latest.input_tokens || 0);
  const cached = Number(latest.cache_read_tokens || 0);
  const contextTokens = uncached + cached;
  const cacheHitPct = contextTokens > 0 ? Math.round((cached / contextTokens) * 100) : 0;
  const stepIdx = Number(latest.step_index ?? -1);

  const softLimit = rec.mode === "eco" ? 80000 : 120000;
  const hardLimit = rec.mode === "eco" ? 140000 : 180000;
  const ultraBase = rec.mode === "eco" ? 220000 : 280000;
  const ultraStep = 120000;

  // Rearm thresholds cleanly if context shrank significantly (e.g. after /compact)
  if (rec.warnedSoft && contextTokens < Math.round(softLimit * 0.65)) {
    rec.warnedSoft = false;
    rec.cacheDropWarnCount = 0;
    stateChanged = true;
  }
  if (rec.warnedHard && contextTokens < Math.round(hardLimit * 0.6)) {
    rec.warnedHard = false;
    stateChanged = true;
  }
  if ((rec.lastUltraTier || 0) > 0 && contextTokens < hardLimit) {
    rec.lastUltraTier = 0;
    stateChanged = true;
  }

  const notices = [];

  // 1. Mid-session model switch that dropped KV cache on a warm session (>= 25k),
  //    with step cooldown + per-session cap so repeated switches never spam.
  const currModel = String(latest.model || "");
  if (stepIdx !== rec.lastStep) {
    const prevModel = String(rec.lastModel || "");
    const prevContext = Number(rec.lastContext || 0);
    const warnCount = Number(rec.cacheDropWarnCount || 0);
    const cooledDown =
      rec.lastCacheDropStep < 0 || stepIdx < 0 || stepIdx - rec.lastCacheDropStep >= CACHE_DROP_COOLDOWN_STEPS;
    if (
      prevModel &&
      currModel &&
      prevModel !== currModel &&
      prevContext >= 25000 &&
      cached === 0 &&
      uncached >= 20000 &&
      warnCount < MAX_CACHE_DROP_WARNS &&
      cooledDown
    ) {
      rec.lastCacheDropStep = stepIdx;
      rec.cacheDropWarnCount = warnCount + 1;
      stateChanged = true;
      notices.push(
        `⚠️ **Token Saver**：中途切模型（\`${prevModel}\`→\`${currModel}\`）使快取歸零，重算 **${fmtK(uncached)}** tokens；溫熱會話建議固定主模型、改派子代理。`
      );
    }
    rec.lastStep = stepIdx;
    rec.lastModel = currModel;
    rec.lastContext = contextTokens;
    stateChanged = true;
  }

  // 2. Context watermark alerts (ultra ladder 280k/400k+ > hard 180k > soft 120k)
  if (contextTokens >= ultraBase) {
    const tier = Math.floor((contextTokens - ultraBase) / ultraStep) + 1;
    if (tier > Number(rec.lastUltraTier || 0)) {
      rec.lastUltraTier = tier;
      rec.warnedHard = true;
      rec.warnedSoft = true;
      stateChanged = true;
      notices.push(
        `🚨 **Token Saver 超高水位（${fmtK(contextTokens)}｜快取 ${cacheHitPct}%）**：每輪正重送巨量歷史，請立即 \`/compact\` 或開新對話。`
      );
    }
  } else if (contextTokens >= hardLimit && !rec.warnedHard) {
    rec.warnedHard = true;
    rec.warnedSoft = true;
    stateChanged = true;
    notices.push(
      `⚡ **Token Saver 高水位（${fmtK(contextTokens)}｜快取 ${cacheHitPct}%）**：強烈建議 \`/compact\` 或換主題開新對話。`
    );
  } else if (contextTokens >= softLimit && !rec.warnedSoft) {
    rec.warnedSoft = true;
    stateChanged = true;
    notices.push(
      `💡 **Token Saver 水位提醒（${fmtK(contextTokens)}｜快取 ${cacheHitPct}%）**：告一段落可 \`/compact\`；換無關主題建議開新對話。`
    );
  }

  if (stateChanged) {
    rec.updatedAt = Date.now();
    state[convId] = rec;
    saveState(stateFile, state);
  }

  if (notices.length > 0) {
    process.stdout.write(JSON.stringify(buildNoticeResult(notices.join("\n\n"))));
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
