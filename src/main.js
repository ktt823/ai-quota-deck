import { duration, translateLabel, translateMessage, translatePlan } from "./i18n.js";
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
} from "./polling.js";
import {
  aheadOfPace,
  displayedPercent,
  needsBrowserTab,
  pacePercent,
  usageDisplayLabel,
} from "./widget-model.js";
const { invoke } = window.__TAURI__.core;
const { emitTo, listen } = window.__TAURI__.event;

const PROVIDERS = [
  {
    id: "claude",
    name: "Claude",
    command: "claude_quota",
    setup: "安裝 Browser Bridge 並開啟 claude.ai，或登入 Claude Code。",
    // Claude's undocumented endpoint is more sensitive than the other sources.
    // Poll conservatively while active; the 429 cooldown itself is owned by the
    // Rust side (claude-rate-limit.json) and arrives as retry_after_seconds.
    pollMs: 360_000,
    pauseWhileAway: true,
  },
  {
    id: "codex",
    name: "Codex",
    command: "codex_quota",
    setup: "開啟 Codex App 並登入一次。",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    command: "antigravity_quota",
    setup: "桌面版：安裝 Antigravity CLI（agy）並登入一次。IDE：保持開啟即可。",
    // Without the IDE each check starts the official CLI, so ask less often.
    pollMs: 360_000,
  },
  {
    id: "muse",
    name: "Muse",
    command: "muse_quota",
    setup: "安裝 Muse Code（1.4.13 以上）並登入一次。",
    // Each check starts the official CLI, so ask less often than the others.
    pollMs: 360_000,
  },
  {
    id: "gemini",
    name: "Gemini",
    command: "gemini_quota",
    setup: "安裝選用的 Browser Bridge，開啟 Gemini，再點一次擴充功能圖示。",
    optional: true,
  },
  {
    id: "grok",
    name: "Grok",
    command: "grok_quota",
    setup: "安裝選用的 Browser Bridge（建議），或登入 Grok Build。",
    optional: true,
  },
  {
    id: "grok_bot",
    name: "Grok Bot",
    mark: "GB",
    command: "grok_bot_quota",
    setup: "安裝 Grok Bot 桌面 App 並登入一次。",
  },
];

// Three minutes, matching the sibling Claude tray tool's default. Reading a
// quota costs no quota, so the only cost is request volume against six
// undocumented endpoints — and one of them answers 429 if pushed.
const POLL_MS = 180_000;

// Defensive floor for duplicate lifecycle events or future scheduler changes.
// The visible countdown is the only normal refresh trigger.
const MIN_GAP_MS = 20_000;

// Per provider, and escalating: a failure that repeats usually needs time, not
// another attempt. One rate-limited provider must never slow the others.
const BACKOFF_MS = [60_000, 120_000, 300_000];

// The reference Claude monitor stops all network traffic after five minutes
// without keyboard/mouse input, and immediately on workstation lock.
const IDLE_PAUSE_SECONDS = 5 * 60;

// Let Windows networking and provider apps settle before Claude checks resume.
// This avoids racing Claude Desktop/Code immediately after a long sleep.
const CLAUDE_RESUME_GRACE_MS = 120_000;

// "This account has no such quota" only changes if someone subscribes, so there
// is nothing to gain from asking every three minutes.
const UNAVAILABLE_RECHECK_MS = 1_800_000;

const THEME_KEY = "quota-deck-theme";

const providersEl = document.getElementById("providers");
const providerControlsEl = document.getElementById("provider-controls");
const updatedEl = document.getElementById("updated");
const countdownEl = document.getElementById("countdown");
const widgetModeEl = document.getElementById("widget-mode");
const stripModeEl = document.getElementById("strip-mode");
const themeEl = document.getElementById("theme");
const versionEl = document.getElementById("app-version");

let widgetPreferences = {
  visible: false,
  locked: false,
  strip: false,
  hidden_providers: [],
  usage_display: "used",
  hub: null,
};

const nowSec = () => Math.floor(Date.now() / 1000);

// ── Theme ───────────────────────────────────────────────────────────────────

const darkQuery = matchMedia("(prefers-color-scheme: dark)");

themeEl.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem(THEME_KEY, next);
  document.documentElement.dataset.theme = next;
  void emitTo("widget", "widget-theme-changed", next).catch(() => {});
});

// Follow the system only while the user has expressed no preference of their own.
darkQuery.addEventListener("change", (event) => {
  if (localStorage.getItem(THEME_KEY)) return;
  document.documentElement.dataset.theme = event.matches ? "dark" : "light";
  void emitTo("widget", "widget-theme-changed", document.documentElement.dataset.theme).catch(
    () => {},
  );
});

// ── Companion views ──────────────────────────────────────────────────────────

function applyWidgetPreferences(preferences) {
  widgetPreferences = { ...widgetPreferences, ...preferences };
  const widgetActive = widgetPreferences.visible && !widgetPreferences.strip;
  const stripActive = widgetPreferences.visible && widgetPreferences.strip;
  widgetModeEl.setAttribute("aria-pressed", widgetActive.toString());
  stripModeEl.setAttribute("aria-pressed", stripActive.toString());
  widgetModeEl.title = widgetActive ? "回到主面板" : "顯示桌面小工具";
  stripModeEl.title = stripActive ? "回到主面板" : "顯示橫條";
}

async function setDisplayMode(mode, source) {
  try {
    applyWidgetPreferences(await invoke("set_display_mode", { mode }));
  } catch (error) {
    source.title = `無法切換顯示模式：${error}`;
  }
}

widgetModeEl.addEventListener("click", () => {
  const active = widgetPreferences.visible && !widgetPreferences.strip;
  void setDisplayMode(active ? "dashboard" : "widget", widgetModeEl);
});

stripModeEl.addEventListener("click", () => {
  const active = widgetPreferences.visible && widgetPreferences.strip;
  void setDisplayMode(active ? "dashboard" : "strip", stripModeEl);
});

// ── Formatting ──────────────────────────────────────────────────────────────

function untilReset(resetsAt) {
  if (!resetsAt) return null;
  const left = resetsAt - nowSec();
  return left <= 0 ? "重置中" : `${duration(left)}後重置`;
}

function ago(unixSeconds) {
  const past = nowSec() - unixSeconds;
  return past < 60 ? "剛剛" : `${duration(past)}前`;
}

function updateAge(date) {
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return "剛剛";

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分鐘前`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小時前`;

  const days = Math.floor(hours / 24);
  return `${days} 天前`;
}

/** The provider's own severity wins where it offers one — it knows what "close
 *  to the limit" means for a given plan better than a threshold guessed here.
 *  The 70/90 fallbacks match the sibling extensions. */
function meterVar(percent, severity) {
  if (severity === "critical" || severity === "severe") return "var(--crit)";
  if (severity === "warning") return "var(--warn)";
  if (severity === "normal") return percent >= 90 ? "var(--crit)" : "var(--ok)";
  if (percent >= 90) return "var(--crit)";
  if (percent >= 70) return "var(--warn)";
  return "var(--ok)";
}

// ── Rendering ───────────────────────────────────────────────────────────────

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderWindow(window_) {
  const percent = displayedPercent(window_.percent, widgetPreferences.usage_display);
  const pace = pacePercent(window_, nowSec());
  const displayedPace =
    pace === null ? null : displayedPercent(pace, widgetPreferences.usage_display);

  const row = el("div", "row");
  row.style.setProperty("--meter", meterVar(window_.percent, window_.severity));
  row.style.setProperty("--fill", `${percent}%`);

  const head = el("div", "row-head");
  head.append(el("span", "row-label", translateLabel(window_.label)));

  const figure = el("span", "row-figure", Math.round(percent).toString());
  figure.append(el("span", "unit", `% ${usageDisplayLabel(widgetPreferences.usage_display)}`));
  head.append(figure);
  row.append(head);

  const track = el("div", "track");
  track.append(el("div", "track-fill"));
  if (displayedPace !== null) {
    const mark = el("div", "track-pace");
    mark.style.setProperty("--pace-at", `${displayedPace}%`);
    track.append(mark);
  }
  row.append(track);

  const reset = untilReset(window_.resets_at);
  if (reset) {
    const note = el("p", "row-note", reset);
    if (aheadOfPace(window_, nowSec())) {
      note.append(document.createTextNode(" · "));
      note.append(el("span", "ahead", "用得比進度快"));
    }
    row.append(note);
  }

  return row;
}

function renderProvider(provider, quota) {
  const section = el("section", "provider");

  const head = el("div", "provider-head");
  head.append(el("h2", "provider-name", provider.name));

  if (quota?.status === "ok" && quota.plan) {
    head.append(el("span", "plan", translatePlan(quota.plan)));
  }
  if (quota?.status === "ok" && quota.stale) {
    head.append(el("span", "badge", "快取"));
  }
  section.append(head);

  if (!quota) {
    section.append(el("p", "note", "讀取中…"));
    return section;
  }

  // Nothing is wrong here — the account just has no quota of this kind. Say it
  // plainly and quietly; most people who install the deck will see at least one.
  if (quota.status === "unavailable") {
    section.append(el("p", "note quiet", translateMessage(quota.message)));
    return section;
  }

  // Another application owns this credential and must renew it. Treating this
  // as a transient error would promise retries that cannot possibly help.
  if (quota.status === "action_required") {
    section.append(el("p", "note", translateMessage(quota.message)));
    return section;
  }

  if (quota.status === "error") {
    // The Rust side phrases these as something to do, not as a stack trace.
    const note = el("p", "note", translateMessage(quota.message));
    // A provider we are deliberately leaving alone is waiting, not broken. Say
    // which, or the card looks stuck.
    const waitMs = slot(provider.id).backoffUntil - Date.now();
    if (waitMs > 0) {
      note.append(document.createTextNode(` ${duration(Math.ceil(waitMs / 1000))}後重試。`));
    }
    section.append(note);
    return section;
  }

  for (const window_ of quota.windows) {
    section.append(renderWindow(window_));
  }

  if (quota.breakdown?.length) {
    const list = el("ul", "slices");
    for (const slice of quota.breakdown) {
      const item = el("li", null, slice.label);
      item.append(el("span", null, `${Math.round(slice.percent)}%`));
      list.append(item);
    }
    section.append(list);
  }

  if (quota.stale) {
    const when = quota.stale.observed_at ? ago(quota.stale.observed_at) : "時間不明";
    const note = el("p", "note stale", `來源：${translateMessage(quota.stale.source)} · ${when}`);
    if (quota.stale.reason) {
      note.append(document.createElement("br"), document.createTextNode(translateMessage(quota.stale.reason)));
      const waitMs = slot(provider.id).backoffUntil - Date.now();
      if (waitMs > 0) {
        note.append(
          document.createTextNode(` ${duration(Math.ceil(waitMs / 1000))}後重試。`),
        );
      }
    }
    section.append(note);
  }

  return section;
}

function renderEmptyState(checked, allHidden) {
  const section = el("section", "provider-empty");
  if (allHidden) {
    section.append(el("h2", null, "已隱藏所有服務"));
    section.append(el("p", null, "可從上方的「AI 來源與顯示」重新開啟服務。"));
    return section;
  }
  section.append(el("h2", null, checked ? "沒有偵測到服務" : "正在檢查服務…"));
  section.append(
    el(
      "p",
      null,
      checked
        ? "請先執行一次 Claude Code、Codex、Antigravity IDE 或 Muse Code；Claude 網頁版、Gemini 與 Grok 請設定 Browser Bridge。"
        : "正在尋找 Claude Code、Codex、Antigravity、Muse、Gemini 與 Grok 的登入資料。",
    ),
  );
  return section;
}

function renderProviderControls(missingProviders) {
  providerControlsEl.replaceChildren();

  const activeIds = new Set(activeProviders().map(({ id }) => id));
  const displayName = widgetPreferences.usage_display === "remaining" ? "剩餘" : "已用";
  const button = el("button", "sources-trigger");
  button.type = "button";
  button.setAttribute("aria-expanded", sourcesExpanded.toString());
  button.setAttribute("aria-controls", "source-picker");
  button.setAttribute(
    "aria-label",
    `選擇 AI 來源與額度顯示方式。目前顯示 ${activeIds.size} / ${PROVIDERS.length} 個服務，數值為${displayName}額度。`,
  );

  const orbit = el("span", "source-orbit");
  orbit.setAttribute("aria-hidden", "true");
  for (const provider of PROVIDERS) {
    const dot = el("span", "source-dot");
    dot.dataset.source = provider.id;
    if (!activeIds.has(provider.id)) dot.classList.add("is-hidden");
    orbit.append(dot);
  }

  const copy = el("span", "sources-trigger-copy");
  copy.append(
    el("span", "sources-trigger-label", "AI 來源與顯示"),
    el(
      "span",
      "sources-trigger-meta",
      `顯示 ${activeIds.size} / ${PROVIDERS.length} · ${displayName}`,
    ),
  );
  button.append(orbit, copy, el("span", "sources-chevron"));
  button.addEventListener("click", () => {
    sourcesExpanded = !sourcesExpanded;
    render();
    if (sourcesExpanded) {
      document.querySelector(".source-toggle input")?.focus();
    }
  });
  providerControlsEl.append(button);

  if (!sourcesExpanded) return;

  const panel = el("div", "source-picker");
  panel.id = "source-picker";
  const heading = el("div", "source-picker-head");
  heading.append(
    el("strong", null, "顯示的服務"),
    el("span", null, "隱藏的服務不會被查詢。"),
  );
  panel.append(heading);

  const list = el("div", "source-list");
  for (const provider of PROVIDERS) {
    const visible = activeIds.has(provider.id);
    const item = el("label", "source-option");
    item.dataset.source = provider.id;
    if (!visible) item.classList.add("is-hidden");

    const mark = el("span", "source-mark", provider.mark ?? provider.name.slice(0, 1));
    mark.dataset.source = provider.id;
    mark.setAttribute("aria-hidden", "true");

    const details = el("span", "source-copy");
    const name = el("span", "source-name", provider.name);
    if (provider.optional) name.append(el("span", "source-optional", "Bridge"));
    details.append(name, el("span", "source-status", providerStatus(provider, visible)));

    const toggle = el("span", "source-toggle");
    const checkbox = el("input");
    checkbox.type = "checkbox";
    checkbox.checked = visible;
    checkbox.dataset.provider = provider.id;
    checkbox.setAttribute("aria-label", `顯示 ${provider.name}`);
    checkbox.addEventListener("change", () => {
      void setProviderHidden(provider, !checkbox.checked, checkbox);
    });
    toggle.append(checkbox, el("span", "source-switch"));
    item.append(mark, details, toggle);
    list.append(item);
  }
  panel.append(list);
  panel.append(renderUsageDisplay(), renderHubSetting());
  if (bridgePath && missingProviders.some(({ id, optional }) => optional || id === "claude")) {
    panel.append(renderBridgeHelp());
  }
  providerControlsEl.append(panel);
}

function renderUsageDisplay() {
  const row = el("div", "usage-display-option");
  const copy = el("span", "usage-display-copy");
  copy.append(
    el("strong", null, "額度數值"),
    el("span", null, "選擇顯示已用或剩餘額度。"),
  );

  const choices = el("div", "usage-display-choices");
  choices.setAttribute("role", "radiogroup");
  choices.setAttribute("aria-label", "額度數值顯示方式");
  for (const [mode, label] of [
    ["used", "已用"],
    ["remaining", "剩餘"],
  ]) {
    const choice = el("label", "usage-display-choice");
    const input = el("input");
    input.type = "radio";
    input.name = "usage-display";
    input.value = mode;
    input.checked = widgetPreferences.usage_display === mode;
    input.dataset.usageDisplay = mode;
    input.addEventListener("change", () => {
      if (input.checked) void setUsageDisplay(mode, input);
    });
    choice.append(input, el("span", null, label));
    choices.append(choice);
  }
  row.append(copy, choices);
  return row;
}

// An always-on Mac can read every quota once for all of the user's computers.
function renderHubSetting() {
  const form = el("form", "hub-setting");
  const input = el("input", "hub-address");
  input.id = "hub-address";
  input.value = widgetPreferences.hub ?? "";
  input.placeholder = "例如 100.101.102.103";
  input.spellcheck = false;
  input.autocomplete = "off";
  const label = el("label", "usage-display-copy");
  label.htmlFor = input.id;
  label.append(
    el("strong", null, "Mac 額度中心"),
    el("span", null, "由常開的 Mac 統一讀取額度。不用就留空。"),
  );
  const save = el("button", "bridge-action", "儲存");
  save.type = "submit";
  const note = el("p", "hub-note");
  note.setAttribute("role", "status");
  const row = el("div", "hub-row");
  row.append(input, save);
  form.append(label, row, note);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    save.disabled = true;
    note.textContent = "連線中…";
    try {
      applyWidgetPreferences(await invoke("set_hub", { address: input.value }));
      input.value = widgetPreferences.hub ?? "";
      note.textContent = widgetPreferences.hub ? "已連線，額度會從 Mac 讀取。" : "已停用。";
      for (const id of ["claude", "codex", "antigravity", "gemini"]) Object.assign(slot(id), { lastAttempt: 0, backoffUntil: 0, recheckAfter: 0 });
      void refresh();
    } catch (error) {
      note.textContent = String(error);
    } finally {
      save.disabled = false;
    }
  });
  return form;
}

async function setUsageDisplay(mode, input) {
  try {
    applyWidgetPreferences(await invoke("set_usage_display", { mode }));
  } catch (error) {
    input.checked = false;
    const current = document.querySelector(
      `[data-usage-display="${widgetPreferences.usage_display}"]`,
    );
    if (current) current.checked = true;
    input.title = `無法變更額度顯示方式：${error}`;
    input.focus();
    return;
  }
  render();
  document.querySelector(`[data-usage-display="${mode}"]`)?.focus();
}

function providerStatus(provider, visible) {
  if (!visible) return "已隱藏 · 暫停查詢";
  const quota = results[provider.id];
  if (!quota) return "檢查連線中…";
  if (quota.status === "not_configured") return provider.setup;
  if (quota.status === "error") return "顯示中 · 自動重試";
  if (quota.status === "action_required") return "顯示中 · 需要處理";
  if (quota.status === "unavailable") return "顯示中 · 沒有額度資料";
  return "顯示於主面板、小工具與橫條";
}

async function setProviderHidden(provider, hidden, checkbox) {
  try {
    applyWidgetPreferences(await invoke("set_provider_hidden", { id: provider.id, hidden }));
  } catch (error) {
    checkbox.checked = !hidden;
    checkbox.title = `無法變更服務顯示狀態：${error}`;
    return;
  }
  render();
  document.querySelector(`[data-provider="${provider.id}"]`)?.focus();
  if (hidden) return;

  // Go through fetchProvider directly rather than refresh([provider]): the
  // cycle-level inFlight guard would silently drop a re-tick made while a
  // cycle is running. The provider's own floor and backoff gates still decide
  // whether a request is actually sent.
  const attempted = await fetchProvider(provider);
  if (attempted) noteProviderObservation(results[provider.id]);
  render();
  document.querySelector(`[data-provider="${provider.id}"]`)?.focus();
}

// The one thing the setup steps cannot be written down without: where the app
// actually staged the bridge. The MSI and NSIS bundles install to different
// roots, so this has to be asked for rather than assumed.
function renderBridgeHelp() {
  const block = el("div", "bridge-help");
  block.append(
    el(
      "p",
      "bridge-step",
      "Browser Bridge：開啟 chrome://extensions，啟用「開發人員模式」，" +
        "按「載入未封裝項目」並選擇此資料夾，再點一次擴充功能圖示。",
    ),
    el("code", "bridge-path", bridgePath),
  );

  const copy = el("button", "bridge-action", "複製路徑");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    let label = "已複製";
    try {
      await navigator.clipboard.writeText(bridgePath);
    } catch {
      label = "複製失敗";
    }
    copy.textContent = label;
    setTimeout(() => (copy.textContent = "複製路徑"), 1500);
  });

  const open = el("button", "bridge-action", "開啟資料夾");
  open.type = "button";
  open.addEventListener("click", async () => {
    try {
      await invoke("reveal_bridge_dir");
    } catch {
      open.textContent = "無法開啟";
      setTimeout(() => (open.textContent = "開啟資料夾"), 1500);
    }
  });

  const actions = el("div", "bridge-actions");
  actions.append(copy, open);
  block.append(actions);
  return block;
}

// The providers the user has left ticked. Only these are scheduled or drawn;
// a hidden provider keeps its results and schedule slot untouched.
function activeProviders() {
  return enabledProviders(PROVIDERS, widgetPreferences.hidden_providers);
}

function allProvidersChecked() {
  return activeProviders().every(({ id }) => results[id]);
}

function configuredProviders() {
  return activeProviders().filter(
    ({ id }) => results[id] && results[id].status !== "not_configured",
  );
}

function render() {
  renderProviderResults();
  // Rebuilding the controls would throw away an address being typed.
  if (document.activeElement?.closest(".hub-setting")) return;
  const active = activeProviders();
  const checked = allProvidersChecked();
  const missing = checked
    ? active.filter(({ id }) => results[id].status === "not_configured")
    : [];
  renderProviderControls(missing);
}

// Provider calls finish independently. Update cards and the companion as each
// one lands without rebuilding the source picker under a user's keyboard focus.
function renderProviderResults() {
  const active = activeProviders();
  const checked = allProvidersChecked();
  const configured = configuredProviders();

  providersEl.replaceChildren(
    ...(configured.length
      ? configured.map((provider) => renderProvider(provider, results[provider.id]))
      : [renderEmptyState(checked, active.length === 0)]),
  );
  publishWidgetSnapshot();
}

function noteProviderObservation(result) {
  const observedAt = providerObservationMs(result);
  if (observedAt == null) return;
  if (!lastUpdatedAt || observedAt > lastUpdatedAt.getTime()) {
    lastUpdatedAt = new Date(observedAt);
  }
}

function publishWidgetSnapshot() {
  const backoffUntil = Object.fromEntries(
    PROVIDERS.map(({ id }) => [id, schedule[id]?.backoffUntil ?? 0]),
  );
  void emitTo("widget", "quota-snapshot", {
    results,
    backoffUntil,
    updatedAt: lastUpdatedAt?.getTime() ?? null,
    theme: document.documentElement.dataset.theme,
    updateVersion,
    alerts: hubAlerts,
  }).catch(() => {});
}

// ── Polling ─────────────────────────────────────────────────────────────────

const results = {};
const schedule = {};
const awaitingPage = new Set();
let hubAlerts = [];
let hubReportedDown = false;
let updateVersion = null;
let inFlight = false;
let lastUpdatedAt = null;
let nextRefreshAt = null;
let refreshTimer = null;
let sourcesExpanded = false;
let bridgePath = null;

document.addEventListener("pointerdown", (event) => {
  if (!sourcesExpanded || providerControlsEl.contains(event.target)) return;
  sourcesExpanded = false;
  render();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !sourcesExpanded) return;
  sourcesExpanded = false;
  render();
  document.querySelector(".sources-trigger")?.focus();
});

function slot(id) {
  return (schedule[id] ??= {
    lastAttempt: 0,
    backoffUntil: 0,
    recheckAfter: 0,
    failures: 0,
    retryingRateLimit: false,
  });
}

async function fetchProvider(provider, { userAway = false } = {}) {
  const state = slot(provider.id);
  const now = Date.now();

  if (provider.pauseWhileAway && userAway) return false;

  if (provider.id === "claude") {
    try {
      const issue = applyClaudeLoginStatus(state, await invoke("claude_login_status"));
      if (issue) {
        results[provider.id] = { status: "action_required", provider: "claude", message: issue };
        return true;
      }
    } catch {
      // A local metadata read failure must not bypass the HTTP cooldown.
    }
  }

  // A provider that asked us to slow down stays untouched until its backoff ends.
  if (now < state.backoffUntil) return false;
  if (now < state.recheckAfter) return false;
  const providerFloor = providerRequestFloor(provider, state.retryingRateLimit, MIN_GAP_MS);
  if (now - state.lastAttempt < providerFloor) return false;
  state.lastAttempt = now;

  try {
    results[provider.id] = await invoke(provider.command);
  } catch (error) {
    // A command that throws is a bug in the deck, not a provider outage; say so
    // rather than blaming the vendor.
    results[provider.id] = {
      status: "error",
      message: `The deck could not run its ${provider.name} check: ${error}`,
    };
  }

  const status = results[provider.id]?.status;
  const retryAfterSeconds = results[provider.id]?.retry_after_seconds;
  const rateLimited =
    typeof retryAfterSeconds === "number" && Number.isFinite(retryAfterSeconds);
  state.backoffUntil = 0;
  state.recheckAfter = 0;

  const retryDelay = providerRetryDelay(
    results[provider.id],
    provider,
    state.failures,
    BACKOFF_MS,
  );

  if (retryDelay !== null) {
    state.backoffUntil = Date.now() + retryDelay;
    state.failures += 1;
    state.retryingRateLimit = rateLimited;
  } else {
    // An unavailable quota is a settled answer, not a failure: no escalation,
    // but no point asking again soon either.
    if (status === "unavailable") state.recheckAfter = Date.now() + UNAVAILABLE_RECHECK_MS;
    state.failures = 0;
    state.retryingRateLimit = false;
  }
  return true;
}

function updateRefreshStatus() {
  if (activeProviders().length === 0) {
    updatedEl.textContent = "已隱藏所有服務";
    countdownEl.textContent = "";
    return;
  }

  const checked = allProvidersChecked();
  const hasConfiguredProvider = configuredProviders().length > 0;

  if (checked && !hasConfiguredProvider) {
    updatedEl.textContent = "等待服務";
    if (inFlight) {
      countdownEl.textContent = "正在檢查服務…";
      return;
    }
    if (!nextRefreshAt) {
      countdownEl.textContent = "已排定檢查";
      return;
    }
    const seconds = Math.max(0, Math.ceil((nextRefreshAt - Date.now()) / 1000));
    countdownEl.textContent = `${duration(seconds)}後再次檢查`;
    return;
  }

  updatedEl.textContent = lastUpdatedAt
    ? `上次更新：${updateAge(lastUpdatedAt)}`
    : "上次更新：—";

  if (inFlight) {
    countdownEl.textContent = "更新中…";
    return;
  }
  if (!nextRefreshAt) {
    countdownEl.textContent = "已排定更新";
    return;
  }
  const seconds = Math.max(0, Math.ceil((nextRefreshAt - Date.now()) / 1000));
  countdownEl.textContent = `${duration(seconds)}後更新`;
}

async function refresh(providers = activeProviders(), { markUpdated = true } = {}) {
  if (inFlight) return;
  inFlight = true;
  updateRefreshStatus();

  const checksActivity = providers.some((provider) => provider.pauseWhileAway);
  const activity = checksActivity ? await invoke("system_activity").catch(() => null) : null;
  const userAway = isUserAway(activity, IDLE_PAUSE_SECONDS);
  await settleProviders(
    providers,
    (provider) => fetchProvider(provider, { userAway }),
    (provider) => {
      if (markUpdated) noteProviderObservation(results[provider.id]);
      renderProviderResults();
      updateRefreshStatus();
    },
  );

  await announceHubAlerts().catch(() => {});
  render();
  inFlight = false;
  updateRefreshStatus();
}

// The hub decides what to announce and also sends it to Telegram; this shows
// the same alerts here. Old ones are skipped, so starting the PC is quiet.
const ANNOUNCE_SECONDS = 30 * 60;
// About half an hour of three-minute checks.
const HUB_DOWN_MISSES = 10;

async function announceHubAlerts() {
  const status = await invoke("hub_status");
  hubAlerts = status?.alerts ?? [];
  if (!status) return;

  const announced = Number(localStorage.getItem("announced-alert")) || 0;
  const fresh = hubAlerts.filter(
    ({ at }) => at > announced && nowSec() - at < ANNOUNCE_SECONDS,
  );
  if (fresh.length) {
    localStorage.setItem("announced-alert", String(Math.max(...fresh.map(({ at }) => at))));
    await invoke("notify", { body: fresh.map(({ text }) => text).join("\n") });
  }

  const down = status.misses >= HUB_DOWN_MISSES;
  if (down && !hubReportedDown) {
    await invoke("notify", { body: "約半小時連不到 Mac mini，額度可能不是最新的。" });
  }
  hubReportedDown = down;
}

function scheduleNextRefresh() {
  clearTimeout(refreshTimer);
  nextRefreshAt = Date.now() + POLL_MS;
  const scheduledAt = nextRefreshAt;
  updateRefreshStatus();
  refreshTimer = setTimeout(async () => {
    if (missedRefreshCycle(Date.now(), scheduledAt, POLL_MS)) deferClaudeAfterResume();
    await refresh();
    scheduleNextRefresh();
  }, POLL_MS);
}

await listen("widget-ready", publishWidgetSnapshot);
await listen("widget-preferences-changed", ({ payload }) => {
  applyWidgetPreferences(payload);
  render();
});
applyWidgetPreferences(await invoke("widget_preferences").catch(() => widgetPreferences));

render();
// Resolved once: the staging path only changes if the user moves their profile.
// A failure here just hides the copy/open shortcuts; the README still has the path.
bridgePath = await invoke("bridge_dir").catch(() => null);

// Rust emits this tick outside the WebView. It recovers an overdue global cycle
// when Chromium throttles the hidden dashboard and still lets Claude retry an
// expired 429 independently between those cycles.
function refreshFromNativeTick() {
  if (inFlight) return;
  if (nextRefreshAt && Date.now() >= nextRefreshAt) {
    void (async () => {
      await refresh();
      scheduleNextRefresh();
    })();
    return;
  }
  const claude = activeProviders().find(({ id }) => id === "claude");
  if (claude) void refresh([claude], { markUpdated: false });
}

function deferClaudeAfterResume() {
  const state = slot("claude");
  state.recheckAfter = resumeGraceDeadline(
    Date.now(),
    state.recheckAfter,
    CLAUDE_RESUME_GRACE_MS,
  );
}

// The widget just opened a missing tab. Its reading lands within seconds, so
// look for it now instead of at the next scheduled check. Rust still decides
// whether Claude's endpoint may be asked.
async function awaitProviderPage({ payload: id }) {
  const provider = activeProviders().find((candidate) => candidate.id === id);
  if (!provider || awaitingPage.has(id)) return;
  awaitingPage.add(id);
  for (let attempt = 0; attempt < 12 && needsBrowserTab(id, results[id], nowSec()); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    Object.assign(slot(id), { lastAttempt: 0, backoffUntil: 0, recheckAfter: 0 });
    if (await fetchProvider(provider)) noteProviderObservation(results[id]);
    renderProviderResults();
    updateRefreshStatus();
  }
  awaitingPage.delete(id);
}

// ── Updates ─────────────────────────────────────────────────────────────────

const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;
const versionLabel = versionEl.textContent;

async function checkUpdate() {
  updateVersion = await invoke("check_update");
  versionEl.classList.toggle("update-ready", Boolean(updateVersion));
  versionEl.textContent = updateVersion ? `更新到 v${updateVersion}` : versionLabel;
  versionEl.title = updateVersion ? "按一下自動下載、安裝並重新啟動" : "檢查更新";
  publishWidgetSnapshot();
}

versionEl.addEventListener("click", async () => {
  versionEl.disabled = true;
  try {
    if (updateVersion) {
      versionEl.textContent = "正在下載更新…";
      await invoke("install_update");
      return;
    }
    versionEl.textContent = "檢查中…";
    await checkUpdate();
    if (!updateVersion) versionEl.textContent = `${versionLabel} 已是最新版`;
  } catch (error) {
    versionEl.textContent = updateVersion ? "更新失敗，再按一次" : "無法檢查更新";
    versionEl.title = String(error);
  } finally {
    versionEl.disabled = false;
  }
});

// Offline at startup is normal; the next check or a click tries again.
void checkUpdate().catch(() => {});
setInterval(() => void checkUpdate().catch(() => {}), UPDATE_CHECK_MS);

await listen("provider-page-opened", awaitProviderPage);
await listen("system-activity-resumed", deferClaudeAfterResume);
await listen("active-refresh-tick", refreshFromNativeTick);

await refresh();
scheduleNextRefresh();
setInterval(updateRefreshStatus, 1000);

// Countdowns and backoff timers are relative, so they go stale between polls
// even when the data does not.
setInterval(() => {
  // A render rebuilds the providers panel, so it would take focus off a
  // checkbox someone is on. Relative times can wait for the next tick.
  if (providerControlsEl.contains(document.activeElement)) return;
  if (Object.keys(results).length) render();
}, 30_000);

// Chromium may throttle this WebView while the tray window is hidden. On
  // reveal, refresh browser-backed caches, notice an Antigravity IDE or Grok
  // Bot sign-in that appeared since, and let Claude catch up after an idle or
  // locked stretch.
// Provider floors and backoff still suppress duplicate calls.
function resumeProviders() {
  return activeProviders().filter(
    ({ id }) =>
      id === "claude" ||
      id === "antigravity" ||
      id === "muse" ||
      id === "gemini" ||
      id === "grok" ||
      id === "grok_bot",
  );
}

function refreshAfterReveal() {
  if (document.hidden) return;
  if (missedRefreshCycle(Date.now(), nextRefreshAt, POLL_MS)) deferClaudeAfterResume();
  void refresh(resumeProviders(), { markUpdated: false });
}

document.addEventListener("visibilitychange", refreshAfterReveal);
window.addEventListener("focus", refreshAfterReveal);
