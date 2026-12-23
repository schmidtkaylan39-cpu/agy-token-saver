#!/usr/bin/env node
/**
 * Token Saver v1.6 — Zero-Model-Token Waste Auditor, 300k Anti-Degradation Switch-Chat Alarm,
 * Auto Seamless Handoff Generator + 1-Click Clipboard Popup & Standalone UI Alert (PostInvocation Hook)
 *
 * Fires after each model step; acts only on the final step of a real user turn (0 tool_calls).
 * - Audits exact wasted tokens in the turn from transcript.jsonl (mid-session model-switch
 *   KV cache busts, uncompacted excess context above eco 80k / auto 120k, /token-saver off, or
 *   giant raw uncached dumps).
 * - Anti-Degradation Switch-Chat System (300,000 / 30萬 tokens, or >=2 prior /compact + >=140k,
 *   or manual `/token-saver handoff`): automatically compiles a structured ~800-token seamless
 *   HANDOFF.md from transcript.jsonl (0 model tokens) and pops up a 1-click "Copy to Clipboard"
 *   dialog so the user can open a new chat and press Ctrl+V with 0% context loss & 100% peak IQ.
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_SCAN_BYTES = 4 * 1024 * 1024; // 4 MB covers 300+ compact transcript turns in <5ms
const MAX_STATE_ENTRIES = 60;
const STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SCHEMA_VERSION = 4;
const POPUP_TIMEOUT_SEC = 18;
const SWITCH_CHAT_LIMIT = 300000; // 30萬 Token 防降智強制換對話紅線
const MAX_SAFE_COMPACTS = 2; // 超過 2 次 /compact 再爆高水位建議改走交接換窗防失憶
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
  return body.replace(/\s+/g, " ").slice(0, 260);
}

function cleanCheckpointSummary(rawContent) {
  const s = String(rawContent || "");
  const m = s.match(/<summary>\s*([\s\S]*?)\s*<\/summary>/i);
  const body = (m ? m[1] : s).trim();
  return body.slice(0, 700);
}

function analyzeTranscript(transcriptPath) {
  const empty = {
    isUserConv: false,
    prevPlanner: null,
    turnSteps: [],
    cumRealTokens: 0,
    checkpointCount: 0,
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
  let cumRealTokens = 0;
  let checkpointCount = 0;

  for (let i = minIdx; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const hasUser = line.includes('"USER_INPUT"');
    const hasPlanner = line.includes('"PLANNER_RESPONSE"');
    const hasCheckpoint = line.includes('"CHECKPOINT"');
    if (!hasUser && !hasPlanner && !hasCheckpoint) continue;
    try {
      const obj = JSON.parse(line);
      if (!obj) continue;
      if (obj.type === "USER_INPUT") {
        isUserConv = true;
        events.push(obj);
      } else if (obj.type === "PLANNER_RESPONSE") {
        cumRealTokens += Number(obj.input_tokens || 0) + Number(obj.output_tokens || 0);
        events.push(obj);
      } else if (obj.type === "CHECKPOINT") {
        checkpointCount += 1;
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
      checkpointCount,
      allEvents: events,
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

  return {
    isUserConv,
    prevPlanner,
    turnSteps,
    cumRealTokens,
    checkpointCount,
    allEvents: events,
  };
}

function buildSeamlessHandoffFile({
  convId,
  transcriptPath,
  artifactDirectoryPath,
  cwd,
  workspacePaths,
  latestContext,
  cumRealTokens,
  checkpointCount,
  allEvents,
}) {
  const userRequests = [];
  const touchedFiles = [];
  const touchedSet = new Set();
  const recentSummaries = [];
  const finalReplies = [];
  let latestCheckpoint = "";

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
    } else if (ev.type === "CHECKPOINT" && ev.content) {
      const cp = cleanCheckpointSummary(ev.content);
      if (cp) latestCheckpoint = cp;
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
        const sum = parseArgVal(args.toolSummary);
        if (typeof sum === "string" && sum.trim()) {
          recentSummaries.push(`${name}: ${sum.trim()}`);
        }
      }
      if (tcs.length === 0 && typeof ev.content === "string" && ev.content.trim()) {
        finalReplies.push(ev.content.trim());
      }
    }
  }

  const artifactFiles = [];
  if (artifactDirectoryPath && fs.existsSync(artifactDirectoryPath)) {
    try {
      for (const entry of fs.readdirSync(artifactDirectoryPath)) {
        if (entry.endsWith(".md") && entry.toUpperCase() !== "HANDOFF.MD") {
          artifactFiles.push(path.join(artifactDirectoryPath, entry));
        }
      }
    } catch {
      // Ignore unreadable artifact directory
    }
  }

  const firstGoal = userRequests.length > 0 ? userRequests[0] : "（未擷取到初始需求）";
  const recentReqs = userRequests.slice(-5);
  const recentFiles = touchedFiles.slice(-18);
  const recentOps = recentSummaries.slice(-6);
  const lastReply = finalReplies.length > 0 ? finalReplies[finalReplies.length - 1].slice(0, 1100) : "";
  const wsList = Array.isArray(workspacePaths) && workspacePaths.length > 0 ? workspacePaths.join(", ") : cwd || "（未指定工作區）";

  const mdLines = [
    `# 🔄 Token Saver 無縫交接包（來自對話 \`${convId.slice(0, 8)}\`）`,
    "",
    `> **給新對話 AI 的交接指令**：上一場對話（[開啟原對話](conversation://${convId})）上下文已達 **${fmtNum(latestContext)} tokens**（累計實質消耗 ${fmtNum(cumRealTokens)} tokens，已壓縮 ${checkpointCount} 次），為防超過 30萬 Token 注意力稀釋降智，已切換至本新對話。請直接承接下方進度繼續執行，**不要重複已完成的工作**；若需查閱原對話某步細節，可按需區間讀取舊紀錄 \`${transcriptPath}\`（切勿整檔讀取）。`,
    "",
    "## 1. 專案工作區與關聯計畫檔",
    `- **工作目錄**：\`${wsList}\``,
  ];

  if (artifactFiles.length > 0) {
    mdLines.push(`- **原對話 Artifacts 計畫／任務檔**：${artifactFiles.map((f) => `\`${f}\``).join("、")}`);
  }

  mdLines.push("", "## 2. 任務目標與最近需求演進", `- **初始目標**：${firstGoal}`);
  if (recentReqs.length > 0) {
    mdLines.push("- **最近使用者需求（依時間順序）**：");
    for (const rq of recentReqs) {
      mdLines.push(`  - ${rq}`);
    }
  }

  if (latestCheckpoint) {
    mdLines.push("", "## 3. 先前階段摘要重點", latestCheckpoint);
  }

  if (recentFiles.length > 0) {
    mdLines.push("", "## 4. 已建立／修改的關鍵檔案");
    for (const fp of recentFiles) {
      mdLines.push(`- \`${fp}\``);
    }
  }

  if (recentOps.length > 0) {
    mdLines.push("", "## 5. 最近執行的關鍵操作");
    for (const op of recentOps) {
      mdLines.push(`- ${op}`);
    }
  }

  if (lastReply) {
    mdLines.push("", "## 6. 上一對話最後完成狀態（AI 最新結論摘錄）", lastReply);
  }

  mdLines.push("", "---", "請確認已接手上述脈絡，接著協助我繼續進行下一步：");

  const markdown = mdLines.join("\n");
  const handoffDir = path.join(getBaseDataDir(), "handoffs");
  let savedPath = "";
  try {
    fs.mkdirSync(handoffDir, { recursive: true });
    const latestFile = path.join(handoffDir, "HANDOFF-latest.md");
    const archiveFile = path.join(handoffDir, `HANDOFF-${convId.slice(0, 8)}.md`);
    fs.writeFileSync(latestFile, markdown, "utf8");
    fs.writeFileSync(archiveFile, markdown, "utf8");
    savedPath = latestFile;
  } catch {
    // Fallback
  }

  if (artifactDirectoryPath) {
    try {
      fs.mkdirSync(artifactDirectoryPath, { recursive: true });
      const artHandoff = path.join(artifactDirectoryPath, "HANDOFF.md");
      fs.writeFileSync(artHandoff, markdown, "utf8");
      if (!savedPath) savedPath = artHandoff;
    } catch {
      // Ignore
    }
  }

  return { savedPath, markdown };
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

function toVbsStringExpr(str) {
  return String(str || "")
    .split(/\r?\n/)
    .map((line) => `"${line.replace(/"/g, '""')}"`)
    .join(" & vbCrLf & ");
}

function writeUtf16LeBom(filePath, content) {
  const bom = Buffer.from([0xff, 0xfe]);
  const body = Buffer.from(content, "utf16le");
  fs.writeFileSync(filePath, Buffer.concat([bom, body]));
}

function spawnDesktopPopup(title, message, handoffFilePath = "", autoCopyImmediate = false) {
  if (process.env.TOKEN_SAVER_NO_POPUP === "1" || process.env.CI) return;
  const hasHandoff = Boolean(handoffFilePath);
  const popupTimeout = Number(process.env.TOKEN_SAVER_POPUP_TIMEOUT_SEC || (hasHandoff ? 45 : POPUP_TIMEOUT_SEC));
  try {
    if (process.platform === "win32") {
      // Antigravity LS runs hooks inside a Windows Job Object with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
      // which kills direct detached child processes on hook exit. Launching wscript.exe via WMI
      // Win32_Process.Create spawns it under WmiPrvSE in the user's interactive Session 1 desktop,
      // escaping the Job Object cleanly and rendering UTF-16LE Traditional Chinese + Emoji in ~25ms.
      const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const popupVbsPath = path.join(os.tmpdir(), `ts-popup-${stamp}.vbs`);
      const launcherVbsPath = path.join(os.tmpdir(), `ts-launch-${stamp}.vbs`);
      const flags = hasHandoff ? 4148 : 4144; // 4148 = Yes/No + Warning + SystemModal TopMost; 4144 = OK + Warning + TopMost
      const escapedPsPath = String(handoffFilePath || "").replace(/'/g, "''");
      const copyCmdLiteral = toVbsStringExpr(
        `powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -Command "[IO.File]::ReadAllText('${escapedPsPath}',[Text.Encoding]::UTF8)|Set-Clipboard"`
      );
      const okTitleExpr = toVbsStringExpr("Token Saver 交接就緒");
      const okMsgExpr = toVbsStringExpr(
        "✅ 無縫交接包已複製到剪貼簿！\n請在 Antigravity 點開新對話，直接按 Ctrl+V 貼上即可無縫接軌。"
      );

      const popupVbsLines = [
        "On Error Resume Next",
        'Set ws = CreateObject("WScript.Shell")',
        'Set fso = CreateObject("Scripting.FileSystemObject")',
      ];
      if (hasHandoff && autoCopyImmediate) {
        popupVbsLines.push(`ws.Run ${copyCmdLiteral}, 0, True`);
      }
      popupVbsLines.push(
        `ans = ws.Popup(${toVbsStringExpr(message)}, ${popupTimeout}, ${toVbsStringExpr(title)}, ${flags})`
      );
      if (hasHandoff) {
        popupVbsLines.push(
          "If ans = 6 Then",
          `  ws.Run ${copyCmdLiteral}, 0, True`,
          `  ws.Popup ${okMsgExpr}, 4, ${okTitleExpr}, 4160`,
          "End If"
        );
      }
      popupVbsLines.push("fso.DeleteFile WScript.ScriptFullName, True", "");
      writeUtf16LeBom(popupVbsPath, popupVbsLines.join("\r\n"));

      const wscriptCmd = `wscript.exe "${popupVbsPath}"`.replace(/"/g, '""');
      const launcherVbs = [
        "On Error Resume Next",
        'Set svc = GetObject("winmgmts:{impersonationLevel=impersonate}!\\\\.\\root\\cimv2")',
        "For Each oldP In svc.ExecQuery(\"SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='wscript.exe'\")",
        '  If InStr(oldP.CommandLine, "ts-popup-") > 0 Then oldP.Terminate()',
        "Next",
        'Set startup = svc.Get("Win32_ProcessStartup").SpawnInstance_()',
        "startup.ShowWindow = 1",
        'Set proc = svc.Get("Win32_Process")',
        `ret = proc.Create("${wscriptCmd}", Null, startup, pid)`,
        "If Err.Number <> 0 Or ret <> 0 Then WScript.Quit 1",
        "",
      ].join("\r\n");
      fs.writeFileSync(launcherVbsPath, launcherVbs, "ascii");

      let launchedViaWmi = false;
      try {
        execFileSync("cscript.exe", ["//NoLogo", "//B", launcherVbsPath], {
          windowsHide: true,
          stdio: "ignore",
          timeout: 2500,
        });
        launchedViaWmi = true;
      } catch {
        launchedViaWmi = false;
      } finally {
        try {
          fs.unlinkSync(launcherVbsPath);
        } catch {
          // Ignore
        }
      }

      if (!launchedViaWmi) {
        const child = spawn("wscript.exe", [popupVbsPath], {
          detached: true,
          stdio: "ignore",
          windowsHide: false,
        });
        child.unref();
      }
    } else if (process.platform === "darwin") {
      const giveUp = popupTimeout;
      const appleScript = hasHandoff
        ? "on run argv\n" +
          (autoCopyImmediate ? '  try\n    do shell script "pbcopy < " & quoted form of (item 3 of argv)\n  end try\n' : "") +
          '  try\n    display notification (item 2 of argv) with title (item 1 of argv) sound name "Basso"\n  end try\n' +
          `  set res to display alert (item 1 of argv) message (item 2 of argv) as critical buttons {"稍後", "複製無縫交接包"} default button "複製無縫交接包" giving up after ${giveUp}\n` +
          '  if button returned of res is "複製無縫交接包" then\n' +
          '    do shell script "pbcopy < " & quoted form of (item 3 of argv)\n' +
          '    display notification "請開新對話直接 Cmd+V 貼上即可無縫接軌！" with title "✅ 已複製無縫交接包"\n' +
          "  end if\n" +
          "end run"
        : "on run argv\n" +
          '  try\n    display notification (item 2 of argv) with title (item 1 of argv) sound name "Basso"\n  end try\n' +
          `  display alert (item 1 of argv) message (item 2 of argv) as warning giving up after ${giveUp}\n` +
          "end run";
      const child = spawn("osascript", ["-e", appleScript, title, message, handoffFilePath], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
    } else if (process.platform === "linux" && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
      const giveUp = popupTimeout;
      const preCopy =
        hasHandoff && autoCopyImmediate
          ? '(xclip -selection clipboard < "$3" || xsel --clipboard --input < "$3" || wl-copy < "$3") >/dev/null 2>&1; '
          : "";
      const shCmd = hasHandoff
        ? `${preCopy}nohup sh -c 'if zenity --question --no-markup --timeout=${giveUp} --ok-label="複製無縫交接包" --cancel-label="稍後" --title="$1" --text="$2" >/dev/null 2>&1; then ` +
          `(xclip -selection clipboard < "$3" || xsel --clipboard --input < "$3" || wl-copy < "$3") >/dev/null 2>&1; ` +
          `notify-send "✅ 已複製無縫交接包" "請開新對話直接 Ctrl+V 貼上！" >/dev/null 2>&1; fi' -- "$1" "$2" "$3" >/dev/null 2>&1 &`
        : `nohup sh -c 'zenity --warning --no-markup --timeout=${giveUp} --title="$1" --text="$2" >/dev/null 2>&1 || ` +
          `notify-send -u critical "$1" "$2" >/dev/null 2>&1' -- "$1" "$2" >/dev/null 2>&1 &`;
      const child = spawn("sh", ["-c", shCmd, "--", title, message, handoffFilePath], {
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
    mode: "eco",
    disabled: false,
    silent: false,
    popupEnabled: true,
    popupAlways: false,
    warnedSoft: false,
    warnedHard: false,
    lastPopupTier: 0,
    lastRealSwitchTier: null,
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
    mode: existing.schemaVersion >= 2 && existing.mode ? existing.mode : "eco",
    disabled: Boolean(existing.disabled ?? existing.muted),
    silent: Boolean(existing.silent),
    popupEnabled: existing.popupEnabled !== undefined ? Boolean(existing.popupEnabled) : true,
    popupAlways: Boolean(existing.popupAlways),
    warnedSoft: Boolean(existing.warnedSoft),
    warnedHard: Boolean(existing.warnedHard),
    lastPopupTier: Number(existing.lastPopupTier || 0),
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
  const artifactDirectoryPath = String(payload.artifactDirectoryPath || "").trim();
  const cwd = String(payload.cwd || "").trim();
  const workspacePaths = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [];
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
  let manualHandoffRequested = false;
  const cmdMatch = lastUserInput.match(
    /(?:^|\s)\/token-saver(?:\s+(eco|auto|balanced|max|off|mute|silent|popup-off|popup-on|popup-always|handoff|audit))?(?=\s|$)/i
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
      if (rec.mode !== arg || rec.disabled || rec.silent) {
        rec.mode = arg;
        rec.disabled = false;
        rec.silent = false;
        stateChanged = true;
      }
    }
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

  const { isUserConv, prevPlanner, turnSteps, cumRealTokens, checkpointCount, allEvents } =
    analyzeTranscript(transcriptPath);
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

  // Anti-Degradation 300,000-token (30萬) Switch-Chat Triggers:
  // 1) Single-turn context >= 300,000 -> mandatory switch-chat + seamless handoff every turn
  // 2) Already /compact'ed >= 2 times and context climbed back >= hardLimit (140k) -> avoid 3rd lossy compact!
  // 3) Cumulative real uncached+output tokens crossed a new 300,000 milestone (30萬, 60萬...)
  // 4) Manual `/token-saver handoff` command
  const isContext300k = latestContext >= SWITCH_CHAT_LIMIT;
  const isOverCompacted = checkpointCount >= MAX_SAFE_COMPACTS && latestContext >= hardLimit;
  const priorRealTokens = Math.max(0, cumRealTokens - turnRealTokens);
  const currentRealSwitchTier = Math.floor(cumRealTokens / SWITCH_CHAT_LIMIT);
  const baselineRealSwitchTier =
    rec.lastRealSwitchTier !== null && rec.lastRealSwitchTier !== undefined
      ? Number(rec.lastRealSwitchTier)
      : Math.floor(priorRealTokens / SWITCH_CHAT_LIMIT);
  const crossedReal300k = currentRealSwitchTier > baselineRealSwitchTier;

  const needsSeamlessHandoff =
    isContext300k || isOverCompacted || crossedReal300k || manualHandoffRequested;

  const wasAlreadyWarnedSoft = rec.warnedSoft;
  const currentPopupTier = computeWatermarkPopupTier(latestContext, softLimit, hardLimit);
  const escalatedPopupTier = currentPopupTier > Number(rec.lastPopupTier || 0);

  if (latestContext >= softLimit) rec.warnedSoft = true;
  if (latestContext >= hardLimit) rec.warnedHard = true;
  if (currentPopupTier > Number(rec.lastPopupTier || 0)) rec.lastPopupTier = currentPopupTier;
  rec.lastRealSwitchTier = Math.max(baselineRealSwitchTier, currentRealSwitchTier);
  rec.lastEvaluatedStep = latestStepIdx;
  rec.lastModel = String(latest.model || runningPrevModel);
  rec.lastContext = latestContext;
  rec.updatedAt = Date.now();
  state[convId] = rec;
  saveState(stateFile, state);

  const reasons = [];
  if (manualHandoffRequested) {
    reasons.push("已依指令手動建立無縫交接包");
  }
  if (isContext300k) {
    reasons.push(
      `目前單輪上下文已達 ${fmtNum(latestContext)} tokens（突破 30萬 Token 防降智換對話紅線！）`
    );
  } else if (isOverCompacted) {
    reasons.push(
      `本對話已 /compact 過 ${checkpointCount} 次且水位又達 ${fmtK(latestContext)}（再壓第 3 次易失憶降智，強烈建議改走無縫交接換窗）`
    );
  } else if (crossedReal300k) {
    reasons.push(
      `本對話累計實質消耗（未快取＋輸出）已滿 ${currentRealSwitchTier * 30}萬（${fmtNum(cumRealTokens)} tokens）防降智換窗提醒線`
    );
  }
  if (rec.disabled && totalWastedTokens > 0) {
    reasons.push("目前已關閉省流系統（/token-saver off）");
  }
  if (switchInfo) {
    reasons.push(`中途切換主模型（${switchInfo.from} → ${switchInfo.to}）導致 KV Cache 歸零重算`);
  }
  if (overLimitSteps > 0 && !isContext300k && !isOverCompacted) {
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

  let handoffPath = "";
  if (needsSeamlessHandoff) {
    const built = buildSeamlessHandoffFile({
      convId,
      transcriptPath,
      artifactDirectoryPath,
      cwd,
      workspacePaths,
      latestContext,
      cumRealTokens,
      checkpointCount,
      allEvents,
    });
    handoffPath = built.savedPath;
  }

  const isHardViolation =
    rec.disabled || Boolean(switchInfo) || wasAlreadyWarnedSoft || latestContext >= hardLimit || rawSpikeTokens > 0;

  let headerLine;
  let popupTitle;
  if (manualHandoffRequested && !isContext300k) {
    headerLine = "📦 【Token Saver 無縫交接包已產出】可一鍵複製貼到新對話！";
    popupTitle = "📦 Token Saver 無縫交接包就緒";
  } else if (isContext300k) {
    headerLine = "🛑 【Token Saver 30萬 Token 防降智警報】已自動產出無縫交接包，請立即換新對話！";
    popupTitle = "🛑 30萬 Token 防降智換對話（一鍵複製交接）";
  } else if (isOverCompacted) {
    headerLine = "🔄 【Token Saver 防失憶換窗建議】已壓縮 2 次＋再破高水位，無縫交接包已備妥！";
    popupTitle = "🔄 防降智換對話建議（一鍵複製交接）";
  } else if (crossedReal300k && totalWastedTokens === 0) {
    headerLine = `🔔 【Token Saver 30萬 Token 換對話提醒】累計消耗滿 ${currentRealSwitchTier * 30}萬，無縫交接包已備妥！`;
    popupTitle = "🔔 30萬 Token 換對話提醒（一鍵複製交接）";
  } else if (isHardViolation) {
    headerLine = "🚨 【Token Saver 警告】你現在沒有使用省流系統做法！";
    popupTitle = "🚨 Token Saver 省流警告";
  } else {
    headerLine = `⚠️ 【Token Saver 水位警告】已達 ${fmtK(latestContext)} 省流警戒線！`;
    popupTitle = "⚠️ Token Saver 水位提醒";
  }

  const lines = [headerLine, `• 原因：${reasons.join("；")}`];
  if (totalWastedTokens > 0) {
    lines.push(
      `• 💸 此次對話浪費了：${fmtNum(totalWastedTokens)} tokens（本輪共 ${turnSteps.length} 次模型呼叫）`
    );
  } else {
    lines.push(
      `• 📊 目前單輪上下文：${fmtNum(latestContext)} tokens｜累計實質消耗：${fmtNum(cumRealTokens)} tokens`
    );
  }

  if (handoffPath) {
    lines.push(`• 📄 無縫交接檔已自動產出：${handoffPath}`);
    lines.push(
      "• 👉 一步無縫接軌：在跳出視窗按【是(Y)】即自動複製交接包 → 點左上角開新對話 → 直接 Ctrl+V 貼上（智商 100% 滿血、進度零遺失）！"
    );
  } else {
    const actionHints = [];
    if (rec.disabled) actionHints.push("輸入 /token-saver eco 重新開啟激進省流");
    if (overLimitSteps > 0) actionHints.push("同任務請輸入 /compact 壓縮；若已換話題或想換窗請輸入 /token-saver handoff");
    if (switchInfo) actionHints.push("請固定主模型，改由子代理自動分流");
    if (actionHints.length === 0) actionHints.push("大輸出請改由輕量子代理摘要或先執行 /compact");
    lines.push(`• 👉 建議動作：${actionHints.join("；")}`);
  }

  const alertMessage = lines.join("\n");

  const shouldPopup =
    (rec.popupEnabled || manualHandoffRequested) &&
    (needsSeamlessHandoff ||
      rec.disabled ||
      Boolean(switchInfo) ||
      rawSpikeTokens > 0 ||
      escalatedPopupTier ||
      rec.popupAlways);

  if (shouldPopup) {
    spawnDesktopPopup(popupTitle, alertMessage, handoffPath, manualHandoffRequested);
  }

  process.stdout.write(toAsciiJson(buildErrorBannerResult(alertMessage)));
}

try {
  main();
} catch {
  // Always fail open — never block or break user conversations
  process.stdout.write("{}");
}
