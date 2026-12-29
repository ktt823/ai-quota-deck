import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { duration, translateLabel, translateMessage, translatePlan } from "../src/i18n.js";

const PROVIDERS = ["claude", "claude_web", "codex", "antigravity", "muse", "gemini", "grok", "grok_bot", "quota"];

// Text the dashboard never shows: local file faults behind best-effort cache
// writes, and wire-format details that only ever appear inside a translated
// "could not parse …: {error}" wrapper, where the technical part stays as is.
const INTERNAL =
  /^(cannot (create|write|replace|serialize|parse|read (\S+: |\S+$))|.*cache path has no parent|.*(protobuf|usage percentage|base64|unknown format|unexpected length|too large|is not text|authentication failed)|Windows could not unlock|Grok Bot profile decryption|Grok Bot's active account is missing|claude-cli\/|Bearer |Local State$|Grok Bot$|not logged in$)/;

// Covered by the "{0} Repeated rate limits …" entry, and by the test below.
const APPENDED = [
  "Repeated rate limits can also occur with an invalid CLI login. Open a terminal, run claude and check /status; if sign-in has expired, run /login. Claude Desktop may still appear signed in.",
];
const translated = /\p{Script=Han}/u;

function messagesIn(file) {
  const source = fs
    .readFileSync(new URL(`../src-tauri/src/${file}.rs`, import.meta.url), "utf8")
    // Git checks these out with CRLF on Windows.
    .replaceAll("\r\n", "\n")
    .split("#[cfg(test)]\nmod tests")[0]
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\br(#*)".*?"\1/gs, "")
    .replace(/'\\?"'/g, "");
  return [...source.matchAll(/"((?:[^"\\]|\\[\s\S])*)"/g)]
    .map(([, text]) => text.replace(/\\\n\s*/g, "").trim())
    .filter((text) => /[A-Za-z]+[,.;:']? [A-Za-z{(—]/.test(text));
}

test("every message the Rust side can show has a translation", () => {
  const missing = PROVIDERS.flatMap((file) =>
    messagesIn(file)
      .filter((text) => !INTERNAL.test(text))
      .map((text) => text.replace(/\{[^}]*\}/g, "X"))
      .filter((text) => !translated.test(translateMessage(text)))
      .filter((text) => !translated.test(translateLabel(text)))
      .filter((text) => !translated.test(translatePlan(text.replace("X", "1"))))
      .filter((text) => !["AI Pro", ...APPENDED].includes(text))
      .map((text) => `${file}.rs: ${text}`),
  );
  assert.deepEqual(missing, []);
});

test("nested messages translate all the way in", () => {
  assert.equal(
    translateMessage(
      "the Claude usage endpoint is rate limiting these checks — the deck will slow down.",
    ),
    "Claude 用量服務正在限制查詢頻率，面板會自動放慢。",
  );
  assert.match(
    translateMessage(
      `the Claude usage endpoint is rate limiting these checks — the deck will slow down. ${APPENDED[0]}`,
    ),
    /^Claude 用量服務正在限制查詢頻率，面板會自動放慢。若一再被限制/,
  );
  assert.equal(
    translateMessage("the Codex usage endpoint returned 503 Service Unavailable"),
    "Codex 用量服務回傳 503 Service Unavailable",
  );
});

test("unknown text is passed through", () => {
  assert.equal(translateMessage("something new"), "something new");
  assert.equal(translateLabel("Weekly · Opus"), "每週 · Opus");
  assert.equal(translateLabel("Fast · 30 / 40 left"), "Fast · 剩 30 / 40");
  assert.equal(translateLabel("3-day"), "3 天");
  assert.equal(translatePlan("Account 2"), "帳號 2");
  assert.equal(translatePlan("Max 5x"), "Max 5x");
});

test("durations read naturally", () => {
  assert.equal(duration(3 * 86_400 + 4 * 3_600), "3 天 4 小時");
  assert.equal(duration(3_660), "1 小時 1 分");
  assert.equal(duration(300), "5 分鐘");
  assert.equal(duration(9), "9 秒");
});
