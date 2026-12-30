export const WIDGET_PROVIDERS = [
  { id: "claude", name: "Claude", logo: "logos/claude.svg" },
  { id: "codex", name: "Codex", logo: "logos/codex.svg" },
  { id: "antigravity", name: "Antigravity", logo: "logos/antigravity.svg" },
  { id: "muse", name: "Muse", logo: "logos/muse.svg" },
  { id: "gemini", name: "Gemini", logo: "logos/gemini.svg" },
  { id: "grok", name: "Grok", logo: "logos/grok.svg" },
  { id: "grok_bot", name: "Grok Bot", logo: "logos/grok_bot.svg" },
];

// Providers read from a browser tab, and how the backend says the tab is
// missing: old bridge data, or a request to open the page.
const BROWSER_TABS = {
  claude: {
    source: "Claude browser extension",
    message: "Open claude.ai in a browser so the Browser Bridge can update this card.",
  },
  gemini: {
    source: "Gemini browser extension",
    message: "Open Gemini in a browser once so its extension can update this card.",
  },
};

// Shorter gaps are normal for a background tab and only show as cached.
const MISSING_TAB_SECONDS = 15 * 60;

export function needsBrowserTab(providerId, quota, nowSeconds) {
  const tab = BROWSER_TABS[providerId];
  if (!tab || !quota) return false;
  return quota.stale
    ? quota.stale.source === tab.source &&
        nowSeconds - (quota.stale.observed_at ?? 0) >= MISSING_TAB_SECONDS
    : quota.status === "action_required" && quota.message === tab.message;
}

// How far through the window we are, as a percentage. Needs both a duration
// and an end; a row lacking either gets no pace mark.
export function pacePercent(window_, nowSeconds) {
  const { window_seconds: length, resets_at: end } = window_;
  if (!length || !end) return null;
  const elapsed = (nowSeconds - (end - length)) / length;
  return Math.min(100, Math.max(0, elapsed * 100));
}

// A few points of slack before calling a window "ahead of pace", so a row does
// not flicker in and out of the warning as the clock ticks.
const PACE_TOLERANCE = 4;

export function aheadOfPace(window_, nowSeconds) {
  const pace = pacePercent(window_, nowSeconds);
  return pace !== null && window_.percent > pace + PACE_TOLERANCE;
}

// A weekly window that is about to reset with plenty left is worth using up.
// Same rule as WASTE_* in mac-hub/alerts.py.
export function aboutToBeWasted(window_, nowSeconds) {
  const left = (window_.resets_at ?? 0) - nowSeconds;
  return window_.window_seconds === 604_800 && left > 0 && left <= 86_400 && window_.percent <= 60;
}

// Which providers the strip should flash: an alert from the last few minutes.
const FLASH_SECONDS = 10 * 60;

export function flashingProviders(alerts = [], nowSeconds) {
  return new Set(
    alerts
      .filter(({ at, kind }) => kind !== "back" && nowSeconds - at < FLASH_SECONDS)
      .map(({ provider }) => provider),
  );
}

// Clock time at which a five-hour window resets. An untouched window has no
// real deadline: the provider reports "five hours from now", which keeps moving.
export function sessionResetTime(window_, nowSeconds) {
  if (compactWindowLabel(window_) !== "5h" || !(window_.percent > 0)) return null;
  if (!window_.resets_at || window_.resets_at <= nowSeconds) return null;
  return new Date(window_.resets_at * 1000).toLocaleTimeString("zh-TW", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

// The snapshot still carries results for hidden providers (their schedule and
// cached rows survive a hide), so the companion filters by preference itself.
export function visibleProviders(providers, results, hiddenProviders = []) {
  return providers.filter(
    ({ id }) =>
      !hiddenProviders.includes(id) && results[id] && results[id].status !== "not_configured",
  );
}

export function isSevenDayWindow(window_) {
  return window_.window_seconds === 7 * 24 * 60 * 60 || /^weekly\b/i.test(window_.label);
}

export function compactWindowLabel(window_) {
  const scopedLabel = window_.label.split("·")[1]?.trim();
  if (scopedLabel) return scopedLabel;

  const seconds = window_.window_seconds;
  if (seconds === 5 * 60 * 60 || /^session\b/i.test(window_.label)) return "5h";
  if (seconds === 24 * 60 * 60 || /^daily\b/i.test(window_.label)) return "1d";
  if (isSevenDayWindow(window_)) return "7d";
  if (seconds === 30 * 24 * 60 * 60 || /^monthly\b/i.test(window_.label)) return "30d";
  return window_.label.length > 8 ? `${window_.label.slice(0, 7)}…` : window_.label;
}

const isGeminiPool = (window_) => /·\s*Gemini$/.test(window_.label);

// Antigravity has two pools. The Gemini one is shown like any other provider;
// the rest is what its row reveals on hover.
export function hoverWindows(providerId, windows = []) {
  if (providerId !== "antigravity" || !windows.some(isGeminiPool)) return [];
  return windows.filter((window_) => !isGeminiPool(window_)).sort(shorterFirst);
}

const shorterFirst = (a, b) => (a.window_seconds ?? 0) - (b.window_seconds ?? 0);

// Grok shows its single seven-day pool; Grok Bot already reports one weekly
// pool.
export function widgetWindows(providerId, windows = []) {
  if (providerId === "grok") {
    const weekly = windows.filter(isSevenDayWindow);
    return weekly.length ? weekly.slice(0, 1) : windows;
  }
  if (providerId === "grok_bot") {
    const weekly = windows.filter(isSevenDayWindow);
    return weekly.length ? weekly.slice(0, 1) : windows.slice(0, 1);
  }
  if (providerId === "antigravity") {
    const gemini = windows.filter(isGeminiPool).sort(shorterFirst);
    return gemini.length
      ? gemini.map((window_) => ({ ...window_, label: window_.label.split("·")[0].trim() }))
      : windows.filter(isSevenDayWindow);
  }
  return windows;
}

export function quotaTone(percent, severity) {
  if (severity === "critical" || severity === "severe") return "critical";
  if (severity === "warning") return "warning";
  if (severity === "normal") return percent >= 90 ? "critical" : "ok";
  if (percent >= 90) return "critical";
  if (percent >= 70) return "warning";
  return "ok";
}

export function displayedPercent(usedPercent, mode = "used") {
  const used = Math.min(100, Math.max(0, usedPercent));
  return mode === "remaining" ? 100 - used : used;
}

export function usageDisplayLabel(mode = "used") {
  return mode === "remaining" ? "剩餘" : "已用";
}
