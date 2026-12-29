import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const hook = read("src-tauri/installer-hooks.nsh");
const config = JSON.parse(read("src-tauri/tauri.conf.json"));

test("only Tauri's finish-page action creates the desktop shortcut", () => {
  assert.equal(config.productName, "AI 額度面板");
  assert.equal(config.bundle.windows.nsis.template, undefined);
  assert.doesNotMatch(hook, /CreateShortcut/);
});

test("update-mode uninstall preserves current shortcuts", () => {
  const guarded = hook.slice(hook.indexOf("${If} $UpdateMode <> 1"), hook.indexOf("${EndIf}"));
  assert.match(guarded, /Delete "\$DESKTOP\\\$\{PRODUCTNAME\}\.lnk"/);
  assert.equal(hook.match(/Delete /g).length, guarded.match(/Delete /g).length);
});

// Sharing any of these with upstream would make the two apps overwrite each
// other's settings, autostart entry or browser registration.
test("this fork can be installed next to upstream", () => {
  const upstream = /joshuawang|join\("ai-quota-deck"\)|= "AI Quota Deck"/i;
  assert.doesNotMatch(config.identifier, upstream);
  for (const file of ["native_host", "bridge", "startup", "widget", "claude", "claude_rate_limit"]) {
    assert.doesNotMatch(read(`src-tauri/src/${file}.rs`), upstream, file);
  }
  assert.doesNotMatch(read("browser-bridge/src/background.js"), upstream);
});

test("every place that names the version agrees", () => {
  const { version } = config;
  assert.equal(JSON.parse(read("package.json")).version, version);
  assert.equal(JSON.parse(read("browser-bridge/manifest.json")).version, version);
  assert.match(read("src-tauri/Cargo.toml"), new RegExp(`^version = "${version}"$`, "m"));
  assert.ok(read("src/index.html").includes(`v${version}`));
});
