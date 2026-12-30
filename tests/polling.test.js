import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  applyClaudeLoginStatus,
  enabledProviders,
  isUserAway,
  missedRefreshCycle,
  providerObservationMs,
  providerRequestFloor,
  providerRetryDelay,
  resumeGraceDeadline,
  settleProviders,
} from "../src/polling.js";
import {
  aboutToBeWasted,
  aheadOfPace,
  compactWindowLabel,
  displayedPercent,
  flashingProviders,
  hoverWindows,
  needsBrowserTab,
  quotaTone,
  sessionResetTime,
  usageDisplayLabel,
  visibleProviders,
  WIDGET_PROVIDERS,
  widgetWindows,
} from "../src/widget-model.js";

const defaults = [60_000, 120_000, 300_000];
const claude = { pollMs: 360_000 };

test("Claude local login checks preserve cooldown unless credentials change", () => {
  const state = { backoffUntil: 60000, lastAttempt: 200, failures: 3 };
  assert.equal(applyClaudeLoginStatus(state, { generation: 10, issue: null }), null);
  assert.equal(state.backoffUntil, 60000);
  assert.equal(applyClaudeLoginStatus(state, { generation: 10, issue: "Run /login" }), "Run /login");
  assert.equal(state.backoffUntil, 60000);
  applyClaudeLoginStatus(state, { generation: 0, issue: null });
  assert.equal(state.backoffUntil, 60000);
  applyClaudeLoginStatus(state, { generation: 11, issue: null });
  assert.equal(state.backoffUntil, 0);
  assert.equal(state.lastAttempt, 0);
  assert.equal(state.failures, 0);
});

test("Claude pauses at five idle minutes and immediately on lock", () => {
  assert.equal(isUserAway({ idle_seconds: 299, workstation_locked: false }, 300), false);
  assert.equal(isUserAway({ idle_seconds: 300, workstation_locked: false }, 300), true);
  assert.equal(isUserAway({ idle_seconds: 0, workstation_locked: true }, 300), true);
  assert.equal(isUserAway(null, 300), false);
});

test("Claude waits after resume without shortening an existing provider delay", () => {
  assert.equal(resumeGraceDeadline(1_000, 0, 120_000), 121_000);
  assert.equal(resumeGraceDeadline(1_000, 150_000, 120_000), 150_000);
});

test("a timer delayed by sleep is treated as a resume instead of an immediate Claude poll", () => {
  assert.equal(missedRefreshCycle(500_000, 180_000, 180_000), true);
  assert.equal(missedRefreshCycle(359_999, 180_000, 180_000), false);
  assert.equal(missedRefreshCycle(500_000, null, 180_000), false);
});

test("cached Claude rows follow the cooldown the backend reports", () => {
  // Rust owns the 6/12/24/48/60-minute fallback and five-second edge buffer;
  // the frontend preserves the exact remaining cooldown it receives.
  const cooldownStart = { status: "ok", retry_after_seconds: 365 };
  assert.equal(providerRetryDelay(cooldownStart, claude, 0, defaults), 365_000);
  assert.equal(providerRetryDelay(cooldownStart, claude, 3, defaults), 365_000);
  assert.equal(
    providerRetryDelay({ status: "ok", retry_after_seconds: 1078 }, claude, 0, defaults),
    1_078_000,
  );
});

test("a due 429 retry bypasses only the healthy provider cadence", () => {
  assert.equal(providerRequestFloor(claude, false, 20_000), 360_000);
  assert.equal(providerRequestFloor(claude, true, 20_000), 20_000);
});

test("backend Retry-After deadlines pass through without a frontend cap", () => {
  assert.equal(
    providerRetryDelay({ status: "ok", retry_after_seconds: 1078 }, claude, 0, defaults),
    1_078_000,
  );
  assert.equal(
    providerRetryDelay({ status: "error", retry_after_seconds: 3605 }, claude, 0, defaults),
    3_605_000,
  );
});

test("ordinary errors retain the existing provider-local retry schedule", () => {
  assert.equal(providerRetryDelay({ status: "error" }, {}, 0, defaults), 60_000);
  assert.equal(providerRetryDelay({ status: "error" }, {}, 2, defaults), 300_000);
  assert.equal(providerRetryDelay({ status: "ok" }, claude, 0, defaults), null);
  assert.equal(
    providerRetryDelay({ status: "ok", retry_after_seconds: null }, claude, 0, defaults),
    null,
  );
});

test("widget labels quota windows by duration rather than slot", () => {
  assert.equal(compactWindowLabel({ label: "Session (5h)", window_seconds: 18_000 }), "5h");
  assert.equal(compactWindowLabel({ label: "Weekly", window_seconds: 604_800 }), "7d");
  assert.equal(compactWindowLabel({ label: "Monthly", window_seconds: 2_592_000 }), "30d");
});

test("widget prefers Grok's seven-day pool and falls back to real windows", () => {
  const windows = [
    { label: "Daily", window_seconds: 86_400 },
    { label: "Weekly", window_seconds: 604_800 },
  ];
  assert.deepEqual(widgetWindows("grok", windows), [windows[1]]);
  assert.deepEqual(widgetWindows("grok_bot", windows), [windows[1]]);
  assert.deepEqual(widgetWindows("gemini", windows), windows);
  const free = [
    { label: "Fast · 2 / 2 left", window_seconds: null },
    { label: "Think · 1 / 2 left", window_seconds: null },
  ];
  assert.deepEqual(widgetWindows("grok", free), free);
  assert.deepEqual(widgetWindows("grok_bot", [windows[0]]), [windows[0]]);
});

test("Antigravity shows its Gemini pool and keeps the other for hover", () => {
  const windows = [
    { label: "Weekly · Gemini", window_seconds: 604_800, percent: 18 },
    { label: "Session (5h) · Gemini", window_seconds: 18_000, percent: 3 },
    { label: "Weekly · Claude+GPT", window_seconds: 604_800, percent: 16 },
    { label: "Session (5h) · Claude+GPT", window_seconds: 18_000, percent: 33 },
  ];
  const shown = widgetWindows("antigravity", windows);
  assert.deepEqual(shown.map(compactWindowLabel), ["5h", "7d"]);
  assert.deepEqual(shown.map(({ percent }) => percent), [3, 18]);
  assert.deepEqual(hoverWindows("antigravity", windows), [windows[3], windows[2]]);
  assert.deepEqual(hoverWindows("claude", windows), []);

  // Without a Gemini pool nothing is hidden behind the hover.
  assert.deepEqual(widgetWindows("antigravity", windows.slice(2)), [windows[2]]);
  assert.deepEqual(hoverWindows("antigravity", windows.slice(2)), []);
});

test("widget colors match the extension thresholds", () => {
  assert.equal(quotaTone(69.9), "ok");
  assert.equal(quotaTone(70), "warning");
  assert.equal(quotaTone(90), "critical");
  assert.equal(quotaTone(80, "normal"), "ok");
  assert.equal(quotaTone(20, "warning"), "warning");
  assert.equal(quotaTone(20, "severe"), "critical");
});

test("usage display can show consumed or remaining allowance", () => {
  assert.equal(displayedPercent(40, "used"), 40);
  assert.equal(displayedPercent(40, "remaining"), 60);
  assert.equal(displayedPercent(-5, "remaining"), 100);
  assert.equal(displayedPercent(105, "remaining"), 0);
  assert.equal(usageDisplayLabel("used"), "已用");
  assert.equal(usageDisplayLabel("remaining"), "剩餘");
});

test("last-updated uses observations, never failed attempt time", () => {
  assert.equal(providerObservationMs({ status: "error", fetched_at: 2_000 }), null);
  assert.equal(providerObservationMs({ status: "action_required", fetched_at: 2_000 }), null);
  assert.equal(providerObservationMs({ status: "ok", fetched_at: 2_000 }), 2_000_000);
  assert.equal(
    providerObservationMs({
      status: "ok",
      fetched_at: 2_000,
      stale: { observed_at: 1_000 },
    }),
    1_000_000,
  );
  assert.equal(
    providerObservationMs({ status: "ok", fetched_at: 2_000, stale: { observed_at: null } }),
    null,
  );
  assert.equal(providerObservationMs({ status: "unavailable", fetched_at: 3_000 }), 3_000_000);
});

test("a fast provider settles before a slow sibling finishes", async () => {
  let releaseSlow;
  const slow = new Promise((resolve) => {
    releaseSlow = resolve;
  });
  const settled = [];
  const all = settleProviders(
    [{ id: "slow" }, { id: "fast" }],
    async ({ id }) => {
      if (id === "slow") await slow;
      return true;
    },
    ({ id }) => settled.push(id),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(settled, ["fast"]);
  releaseSlow();
  await all;
  assert.deepEqual(settled, ["fast", "slow"]);
});

test("a hidden provider leaves the schedule and unknown ids are ignored", () => {
  const providers = [{ id: "claude" }, { id: "codex" }];
  assert.deepEqual(enabledProviders(providers, ["claude"]), [providers[1]]);
  assert.deepEqual(enabledProviders(providers, []), providers);
  assert.deepEqual(enabledProviders(providers), providers);
  assert.deepEqual(enabledProviders(providers, ["antigravity"]), providers);
});

test("widget hides unticked and unconfigured providers but keeps broken ones", () => {
  const results = {
    claude: { status: "ok" },
    codex: { status: "not_configured" },
    gemini: { status: "error" },
    grok: { status: "unavailable" },
  };
  const ids = (providers) => providers.map(({ id }) => id);
  assert.deepEqual(ids(visibleProviders(WIDGET_PROVIDERS, results, ["claude"])), [
    "gemini",
    "grok",
  ]);
  assert.deepEqual(ids(visibleProviders(WIDGET_PROVIDERS, results)), [
    "claude",
    "gemini",
    "grok",
  ]);
  assert.deepEqual(ids(visibleProviders(WIDGET_PROVIDERS, results, ["antigravity"])), [
    "claude",
    "gemini",
    "grok",
  ]);
  assert.deepEqual(visibleProviders(WIDGET_PROVIDERS, {}, []), []);
});

test("only a missing browser tab turns a widget name into a link", () => {
  const now = 1_798_535_000;
  const stale = (source, minutes = 20) => ({
    status: "ok",
    stale: { source, observed_at: now - minutes * 60 },
  });
  const asks = (message) => ({ status: "action_required", message });
  assert.equal(needsBrowserTab("claude", stale("Claude browser extension"), now), true);
  assert.equal(needsBrowserTab("gemini", stale("Gemini browser extension"), now), true);
  assert.equal(needsBrowserTab("gemini", stale("Gemini browser extension", 6), now), false);
  assert.equal(needsBrowserTab("claude", stale("Claude Code"), now), false);
  assert.equal(needsBrowserTab("claude", asks("Claude Code CLI sign-in needs attention."), now), false);
  assert.equal(needsBrowserTab("claude", { status: "ok", stale: null }, now), false);
  assert.equal(needsBrowserTab("codex", stale("Claude browser extension"), now), false);
  assert.equal(needsBrowserTab("claude", undefined, now), false);
});

test("a window is ahead of pace only beyond the tolerance", () => {
  const now = 1_798_535_000;
  const halfway = { window_seconds: 18_000, resets_at: now + 9_000 };
  assert.equal(aheadOfPace({ ...halfway, percent: 54 }, now), false);
  assert.equal(aheadOfPace({ ...halfway, percent: 55 }, now), true);
  assert.equal(aheadOfPace({ percent: 99, window_seconds: 18_000, resets_at: null }, now), false);
});

test("the widget shows a reset time only for a five-hour window in use", () => {
  const now = 1_798_535_000;
  const session = { label: "Session (5h)", window_seconds: 18_000, resets_at: now + 600, percent: 5 };
  assert.match(sessionResetTime(session, now), /^\d\d:\d\d$/);
  assert.equal(sessionResetTime({ ...session, percent: 0 }, now), null);
  assert.equal(sessionResetTime({ ...session, resets_at: now - 1 }, now), null);
  assert.equal(sessionResetTime({ ...session, label: "Weekly", window_seconds: 604_800 }, now), null);
});

test("the strip has a bundled logo for every provider", () => {
  for (const { logo } of WIDGET_PROVIDERS) {
    assert.ok(fs.existsSync(new URL(`../src/${logo}`, import.meta.url)), logo);
  }
});

test("the missing-tab wording matches what the backend sends", () => {
  const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const model = read("src/widget-model.js");
  const wording = [...model.matchAll(/(?:source|message): "([^"]+)"/g)].map(([, text]) => text);
  assert.equal(wording.length, 4);
  const backend = ["claude", "claude_web", "gemini"]
    .map((name) => read(`src-tauri/src/${name}.rs`))
    .join("");
  for (const text of wording) assert.ok(backend.includes(`"${text}"`), text);
});

test("a weekly window with plenty left is flagged only in its last day", () => {
  const now = 1_798_600_000;
  const weekly = { label: "Weekly", window_seconds: 604_800, percent: 60, resets_at: now + 80_000 };
  assert.equal(aboutToBeWasted(weekly, now), true);
  assert.equal(aboutToBeWasted({ ...weekly, percent: 61 }, now), false);
  assert.equal(aboutToBeWasted({ ...weekly, resets_at: now + 90_000 }, now), false);
  assert.equal(aboutToBeWasted({ ...weekly, window_seconds: 18_000 }, now), false);
  assert.equal(aboutToBeWasted({ ...weekly, resets_at: null }, now), false);
});

test("the strip flashes for recent warnings, not for good news or old ones", () => {
  const now = 1_798_600_000;
  const alerts = [
    { provider: "codex", kind: "low", at: now - 60 },
    { provider: "claude", kind: "back", at: now - 60 },
    { provider: "gemini", kind: "low", at: now - 700 },
  ];
  assert.deepEqual([...flashingProviders(alerts, now)], ["codex"]);
  assert.deepEqual([...flashingProviders(undefined, now)], []);
});
