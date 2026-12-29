import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const hook = read("src-tauri/installer-hooks.nsh");
const config = JSON.parse(read("src-tauri/tauri.conf.json"));

const macro = (name) =>
  hook.replaceAll("\r\n", "\n").split(`!macro ${name}`)[1].split("!macroend")[0];

test("only Tauri's finish-page action creates the desktop shortcut", () => {
  assert.equal(config.productName, "AI 額度面板");
  assert.equal(config.bundle.windows.nsis.template, undefined);
  assert.doesNotMatch(hook, /CreateShortcut/);
});

test("update-mode uninstall preserves current shortcuts", () => {
  const guarded = macro("NSIS_HOOK_PREUNINSTALL");
  assert.match(guarded, /^\s*\$\{If\} \$UpdateMode <> 1\n/);
  assert.match(guarded, /Delete "\$DESKTOP\\\$\{PRODUCTNAME\}\.lnk"/);
  assert.equal(hook.match(/Delete /g).length, guarded.match(/Delete /g).length);
});

test("uninstall removes the browser connection, and the data only on request", () => {
  const cleanup = macro("NSIS_HOOK_POSTUNINSTALL");
  assert.match(cleanup, /^\s*\$\{If\} \$UpdateMode <> 1\n/);
  const host = read("src-tauri/src/native_host.rs");
  const name = host.match(/HOST_NAME: &str = "([^"]+)"/)[1];
  const roots = [...host.matchAll(/\("\w+", r"(Software\\[^"]+)"\)/g)].map(([, root]) => root);
  assert.equal(roots.length, 6);
  assert.deepEqual(
    [...cleanup.matchAll(/DeleteRegKey HKCU "([^"]+)"/g)].map(([, key]) => key),
    roots.map((root) => `${root}\\NativeMessagingHosts\\${name}`),
  );
  const dataDir = read("src-tauri/src/quota.rs").match(/DATA_DIR: &str = "([^"]+)"/)[1];
  const [before, onRequest] = cleanup.split("${If} $DeleteAppDataCheckboxState = 1");
  assert.doesNotMatch(before, /RMDir/);
  assert.ok(onRequest.includes(`RMDir /r "$LOCALAPPDATA\\${dataDir}"`));
});

test("the windows run only their own scripts with the permissions they use", () => {
  const { csp } = config.app.security;
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /unsafe|\*|https:/);
  const permissions = ["default", "widget"].flatMap(
    (name) => JSON.parse(read(`src-tauri/capabilities/${name}.json`)).permissions,
  );
  const links = [...read("src/index.html").matchAll(/href="(https:[^"]+)"/g)].map(([, url]) => url);
  const opener = permissions.find((entry) => entry.identifier);
  assert.deepEqual(opener.allow.map(({ url }) => url), links);
  assert.ok(!permissions.some((entry) => String(entry).endsWith(":default")));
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
