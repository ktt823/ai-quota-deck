import { duration, translateLabel, translateMessage, translatePlan } from "./i18n.js";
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
} from "./widget-model.js";

const { invoke } = window.__TAURI__.core;
const { emitTo, listen } = window.__TAURI__.event;

const providersEl = document.getElementById("widget-providers");
const statusEl = document.getElementById("widget-status");
const dragHandleEl = document.getElementById("widget-drag-handle");
const widgetEl = document.querySelector(".widget");
const openDashboardEl = document.getElementById("open-dashboard");
const taskbarOverlayEl = document.getElementById("taskbar-overlay");
const lockWidgetEl = document.getElementById("lock-widget");
const hideWidgetEl = document.getElementById("hide-widget");
const installUpdateEl = document.getElementById("install-update");

let snapshot = { results: {}, backoffUntil: {}, updatedAt: null };
let preferences = {
  visible: false,
  locked: false,
  strip: false,
  taskbar_overlay: false,
  hidden_providers: [],
  usage_display: "used",
};
let resizeFrame = null;

const nowSec = () => Math.floor(Date.now() / 1000);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function age(timestampMs) {
  if (!timestampMs) return "等待資料";
  const seconds = Math.max(0, Math.floor((Date.now() - timestampMs) / 1_000));
  if (seconds < 60) return "剛剛更新";
  return `${duration(seconds)}前更新`;
}

function staleDetails(providerId, quota) {
  if (!quota?.stale) return null;
  const details = ["快取資料"];
  if (quota.stale.observed_at) {
    details[0] = `快取 · ${duration(Math.max(0, nowSec() - quota.stale.observed_at))}前`;
  }
  if (quota.stale.reason) details.push(translateMessage(quota.stale.reason));
  const waitMs = (snapshot.backoffUntil[providerId] ?? 0) - Date.now();
  if (waitMs > 0) details.push(`${duration(Math.ceil(waitMs / 1_000))}後重試`);
  return details.join(" · ");
}

function describe(window_) {
  const percent = displayedPercent(window_.percent, preferences.usage_display);
  const displayLabel = usageDisplayLabel(preferences.usage_display);
  const reset = window_.resets_at
    ? window_.resets_at > nowSec()
      ? ` · ${duration(window_.resets_at - nowSec())}後重置`
      : " · 重置中"
    : "";
  const pace = aheadOfPace(window_, nowSec()) ? " · 用得比進度快" : "";
  const waste = aboutToBeWasted(window_, nowSec()) ? " · 快重置了，不用就浪費" : "";
  return `${translateLabel(window_.label)}：${displayLabel} ${Math.round(percent)}%${reset}${pace}${waste}`;
}

function renderMetric(window_) {
  const ahead = aheadOfPace(window_, nowSec());
  const tone = quotaTone(window_.percent, window_.severity);
  const waste = aboutToBeWasted(window_, nowSec());
  const metric = el("span", `widget-metric ${waste ? "waste" : tone === "ok" && ahead ? "warning" : tone}`);
  const percent = displayedPercent(window_.percent, preferences.usage_display);
  metric.title = describe(window_);
  const figure = el("span", "metric-figure");
  figure.append(el("span", "metric-value", `${Math.round(percent)}%`));
  const resetTime = sessionResetTime(window_, nowSec());
  if (resetTime) figure.append(el("span", "metric-reset", resetTime));
  metric.append(el("span", "metric-period", translateLabel(compactWindowLabel(window_))), figure);
  return metric;
}

function renderProvider(provider, quota, flashing) {
  const needsTab = needsBrowserTab(provider.id, quota, nowSec());
  const row = el(
    "section",
    `widget-provider${needsTab ? " needs-tab" : quota?.stale ? " cached" : ""}${flashing ? " flashing" : ""}`,
  );
  const identity = el("div", "provider-identity");
  const name = el(needsTab ? "button" : "span", "provider-name");
  if (preferences.strip) {
    const logo = el("img", "provider-logo");
    logo.src = provider.logo;
    logo.alt = provider.name;
    name.append(logo);
  } else {
    name.append(provider.name);
  }
  if (needsTab) name.append(" ↗");
  if (needsTab) {
    name.type = "button";
    name.title = preferences.hub
      ? `Mac 沒有傳來 ${provider.name} 的新資料，點一下用這台的瀏覽器開啟`
      : `沒有收到 ${provider.name} 分頁的資料，點一下用瀏覽器開啟`;
    name.setAttribute("aria-label", name.title);
    name.addEventListener("click", () => void openProviderPage(provider.id, name));
  } else {
    name.title = quota?.plan ? `${provider.name} · ${translatePlan(quota.plan)}` : provider.name;
  }
  identity.append(name);

  const stale = staleDetails(provider.id, quota);
  if (stale) {
    const cached = el("span", "cached-label", "快取");
    cached.title = stale;
    identity.append(cached);
    row.title = stale;
  }
  row.append(identity);

  const metrics = el("div", "widget-metrics");
  if (!quota) {
    metrics.append(el("span", "provider-state", "…"));
  } else if (quota.status !== "ok") {
    const quiet = quota.status === "unavailable" || quota.status === "not_configured";
    const state = el("span", `provider-state${quiet ? "" : " problem"}`, quiet ? "—" : "!");
    if (quota.message) state.title = translateMessage(quota.message);
    metrics.append(state);
  } else {
    const windows = widgetWindows(provider.id, quota.windows);
    if (!windows.length) {
      const missing = el("span", "widget-metric unavailable");
      missing.title = `${provider.name} 沒有回報 7 天額度。`;
      missing.append(el("span", "metric-period", "7d"), el("span", "metric-value", "—"));
      metrics.append(missing);
    } else {
      metrics.append(...windows.map(renderMetric));
    }
  }
  row.append(metrics);

  // One tooltip for the whole row, wherever the pointer is.
  const hover = quota?.status === "ok" ? hoverWindows(provider.id, quota.windows) : [];
  if (hover.length) {
    row.querySelectorAll("[title]").forEach((node) => node.removeAttribute("title"));
    row.title = [...hover.map(describe), stale].filter(Boolean).join("\n");
  }
  return row;
}

async function openProviderPage(id, button) {
  try {
    await invoke("open_provider_page", { id });
    await emitTo("main", "provider-page-opened", id);
  } catch (error) {
    button.title = `無法開啟瀏覽器：${error}`;
  }
}

function scheduleResize() {
  if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = null;
    const width = preferences.strip ? stripContentWidth() : widgetContentWidth();
    const height = preferences.strip
      ? document.documentElement.dataset.rows === "2" ? 62 : 40
      : Math.ceil(widgetEl.getBoundingClientRect().height + 12);
    void invoke("resize_widget", { width, height }).catch(() => {});
  });
}

function number(value) {
  return Number.parseFloat(value) || 0;
}

function horizontalExtras(node) {
  const style = getComputedStyle(node);
  return (
    number(style.paddingLeft) +
    number(style.paddingRight) +
    number(style.borderLeftWidth) +
    number(style.borderRightWidth)
  );
}

function visibleChildrenWidth(node) {
  const children = [...node.children].filter(
    (child) => getComputedStyle(child).display !== "none",
  );
  const style = getComputedStyle(node);
  const gap = number(style.columnGap || style.gap);
  return children.reduce((total, child) => {
    const childStyle = getComputedStyle(child);
    return (
      total +
      Math.max(child.scrollWidth, child.getBoundingClientRect().width) +
      number(childStyle.marginLeft) +
      number(childStyle.marginRight)
    );
  }, Math.max(0, children.length - 1) * gap);
}

function metricsWidth(metrics) {
  const metricsStyle = getComputedStyle(metrics);
  const metricsNodes = [...metrics.children];
  const gap = number(metricsStyle.columnGap || metricsStyle.gap);
  return metricsNodes.reduce(
    (total, metric) =>
      total +
      (metric.children.length
        ? visibleChildrenWidth(metric)
        : Math.max(metric.scrollWidth, metric.getBoundingClientRect().width)),
    Math.max(0, metricsNodes.length - 1) * gap,
  );
}

function widgetContentWidth() {
  const headWidth = horizontalExtras(dragHandleEl) + visibleChildrenWidth(dragHandleEl);
  const rowWidths = [...providersEl.querySelectorAll(".widget-provider")].map((row) => {
    const style = getComputedStyle(row);
    const identityColumn = number(style.gridTemplateColumns.split(" ")[0]);
    return (
      horizontalExtras(row) +
      identityColumn +
      number(style.columnGap) +
      metricsWidth(row.querySelector(".widget-metrics"))
    );
  });
  const contentWidth = Math.max(headWidth, ...rowWidths, 188);
  return Math.ceil(contentWidth + horizontalExtras(widgetEl) + horizontalExtras(document.body));
}

function stripContentWidth() {
  const cells = [...providersEl.querySelectorAll(".widget-provider")].map((row) => {
    const style = getComputedStyle(row);
    return (
      horizontalExtras(row) +
      visibleChildrenWidth(row.querySelector(".provider-identity")) +
      number(style.columnGap) +
      metricsWidth(row.querySelector(".widget-metrics"))
    );
  });
  // Every column is as wide as its widest cell.
  const columns = number(getComputedStyle(providersEl).getPropertyValue("--columns")) || 1;
  const providerWidth = Array.from({ length: columns }, (_, column) =>
    Math.max(0, ...cells.filter((_, index) => index % columns === column)),
  ).reduce((total, width) => total + Math.ceil(width), 0);
  const controlsEl = dragHandleEl.querySelector(".widget-controls");
  const controlsWidth = horizontalExtras(dragHandleEl) + controlsEl.getBoundingClientRect().width;
  return Math.ceil(
    (cells.length ? providerWidth : providersEl.scrollWidth) +
      controlsWidth +
      horizontalExtras(widgetEl) +
      horizontalExtras(document.body),
  );
}

function render() {
  const configured = visibleProviders(
    WIDGET_PROVIDERS,
    snapshot.results,
    preferences.hidden_providers,
  );
  const allHidden = WIDGET_PROVIDERS.every(({ id }) => preferences.hidden_providers.includes(id));
  // The taskbar only has room for one row.
  const twoRows = preferences.strip && !preferences.taskbar_overlay && configured.length > 1;
  document.documentElement.dataset.rows = twoRows ? "2" : "1";
  providersEl.style.setProperty("--columns", Math.ceil(configured.length / (twoRows ? 2 : 1)) || 1);
  const flashing = flashingProviders(snapshot.alerts, nowSec());
  providersEl.replaceChildren(
    ...(configured.length
      ? configured.map((provider) => renderProvider(provider, snapshot.results[provider.id], flashing.has(provider.id)))
      : [el("p", "widget-empty", allHidden ? "已隱藏所有服務" : "沒有偵測到服務")]),
  );
  statusEl.textContent = age(snapshot.updatedAt);
  installUpdateEl.hidden = !snapshot.updateVersion;
  if (!installUpdateEl.disabled && !installUpdateEl.classList.contains("failed")) {
    setUpdateTitle(`更新到 v${snapshot.updateVersion}：按一下自動安裝並重新啟動`);
  }
  scheduleResize();
}

function setUpdateTitle(text) {
  installUpdateEl.title = text;
  installUpdateEl.setAttribute("aria-label", text);
}

installUpdateEl.addEventListener("click", async () => {
  installUpdateEl.disabled = true;
  installUpdateEl.classList.remove("failed");
  setUpdateTitle("正在下載更新…");
  try {
    await invoke("install_update");
  } catch (error) {
    installUpdateEl.classList.add("failed");
    setUpdateTitle(`更新失敗：${error}。按一下重試`);
    installUpdateEl.disabled = false;
  }
});

function applyPreferences(next) {
  preferences = { ...preferences, ...next };
  document.documentElement.dataset.locked = preferences.locked.toString();
  document.documentElement.dataset.mode = preferences.strip ? "strip" : "widget";
  document.documentElement.dataset.taskbarOverlay = preferences.taskbar_overlay.toString();
  widgetEl.setAttribute(
    "aria-label",
    preferences.strip ? "AI 額度橫條" : "AI 額度小工具",
  );
  lockWidgetEl.title = preferences.locked ? "解除鎖定位置" : "鎖定位置";
  lockWidgetEl.setAttribute(
    "aria-label",
    preferences.locked ? "解除鎖定位置" : "鎖定位置",
  );
  taskbarOverlayEl.title = preferences.taskbar_overlay
    ? "取消釘選在工作列上方"
    : "釘選在工作列上方";
  taskbarOverlayEl.setAttribute("aria-label", taskbarOverlayEl.title);
  taskbarOverlayEl.setAttribute("aria-pressed", preferences.taskbar_overlay.toString());
  hideWidgetEl.title = preferences.strip ? "隱藏橫條" : "隱藏小工具";
  hideWidgetEl.setAttribute("aria-label", hideWidgetEl.title);
  render();
}

widgetEl.addEventListener("pointerdown", (event) => {
  if (
    event.button !== 0 ||
    (!preferences.strip && preferences.locked) ||
    (!preferences.strip && !event.target.closest(".widget-head")) ||
    event.target.closest("button")
  )
    return;
  event.preventDefault();
  void invoke("start_widget_drag").catch(() => {});
});

widgetEl.addEventListener("dblclick", (event) => {
  if (event.target.closest("button")) return;
  // Strip uses its explicit dashboard button. Treating a quick drag/click as a
  // double-click could otherwise switch modes and make the strip appear to
  // vanish. Widget keeps the convenient header shortcut.
  if (preferences.strip || !event.target.closest(".widget-head")) return;
  void invoke("open_dashboard");
});

openDashboardEl.addEventListener("click", () => void invoke("open_dashboard"));
hideWidgetEl.addEventListener("click", () => void invoke("hide_companion"));
lockWidgetEl.addEventListener("click", () => {
  void invoke("set_widget_locked", { locked: !preferences.locked });
});

taskbarOverlayEl.addEventListener("click", () => {
  void invoke("set_taskbar_overlay", { enabled: !preferences.taskbar_overlay })
    .then(applyPreferences)
    .catch((error) => {
      taskbarOverlayEl.title = `無法變更工作列釘選：${error}`;
    });
});

await listen("quota-snapshot", ({ payload }) => {
  snapshot = payload;
  if (payload.theme) document.documentElement.dataset.theme = payload.theme;
  render();
});
await listen("widget-theme-changed", ({ payload }) => {
  document.documentElement.dataset.theme = payload;
});
await listen("widget-preferences-changed", ({ payload }) => applyPreferences(payload));

applyPreferences(await invoke("widget_preferences").catch(() => preferences));
render();
await emitTo("main", "widget-ready").catch(() => {});
setInterval(() => {
  statusEl.textContent = age(snapshot.updatedAt);
  if (Object.keys(snapshot.results).length) render();
}, 30_000);
