// kfc-hook-helper Codex 迁移回归门（公仓 issue #5，hcjokem 三组 fixture 实证）：
// 0.1.1 的 installCodex 迁移旧版顶层 UserPromptSubmit 混合数组（KFC+非 KFC 条目）时
// 只迁 marker 条目、却按「数组含 marker」整体删旧数组——非 KFC 条目被静默丢弃
// （exit 0 / ok:true / migrated:true），hooks off 也不恢复。Linux（用户市场制品
// SHA256 69d62404…）与 macOS（本仓源码）双侧复现。本门把三组 fixture 的验收标准钉死：
//   case1 混合数组 → 无损迁移（非 KFC 条目进嵌套数组继续在场）
//   case2 纯非 KFC 数组 → 原样保留（不动别人家的配置）
//   case3 纯 KFC 数组 → 照常迁入嵌套（原行为不回归）
//   外加：off 保留非 KFC 条目、备份含完整原始配置、重复 on 幂等。
// 被测面 = helper 本体 install/remove --agent codex（kfc.js hooks on/off 的最终委托点）。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const helper = path.join(
  root,
  "plugins",
  "kfc-plugin",
  "skills",
  "kfc-hook-helper",
  "scripts",
  "kfc-hook-helper.js"
);

// 与 issue #5 报告的 fixture 同构：marker 靠命令里的 kfc-hook-helper.js 识别
const KFC_ENTRY = { hooks: [{ type: "command", command: "node /tmp/kfc-hook-helper.js" }] };
const NON_KFC_ENTRY = { hooks: [{ type: "command", command: "non-kfc-test-entry" }] };

/** 临时 HOME：~/.codex/hooks.json 预置旧版顶层混合形态 + 无关嵌套条目 + 无关键 */
function makeHome(legacyArray) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue5-"));
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  fs.writeFileSync(
    path.join(home, ".codex", "hooks.json"),
    JSON.stringify(
      {
        UserPromptSubmit: legacyArray,
        hooks: {
          UserPromptSubmit: [{ hooks: [{ type: "command", command: "unrelated-nested-entry" }] }],
        },
        otherSetting: true,
      },
      null,
      2
    ) + "\n"
  );
  return home;
}

function runHelper(home, args) {
  return spawnSync(process.execPath, [helper, ...args], {
    encoding: "utf8",
    cwd: root,
    env: { ...process.env, HOME: home },
  });
}

const hooksJson = (home) => path.join(home, ".codex", "hooks.json");
const readConfig = (home) => JSON.parse(fs.readFileSync(hooksJson(home), "utf8"));
const backupNames = (home) =>
  fs.readdirSync(path.join(home, ".codex")).filter((f) => f.startsWith("hooks.json.bak-"));
const markerCount = (config) => JSON.stringify(config).split("kfc-hook-helper").length - 1;

test("case1 混合数组无损迁移：非 KFC 条目进嵌套数组，顶层退役，四事件齐装（issue #5 主诉）", () => {
  const home = makeHome([NON_KFC_ENTRY, KFC_ENTRY]);
  const original = fs.readFileSync(hooksJson(home), "utf8");
  const run = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.ok, true);
  assert.equal(result.result.ok, true);
  assert.equal(result.result.migrated, true, "迁移必须如实上报");

  const config = readConfig(home);
  assert.equal(config.UserPromptSubmit, undefined, "旧版顶层数组退役");
  const nested = config.hooks.UserPromptSubmit;
  assert.ok(
    nested.some((entry) => JSON.stringify(entry).includes("non-kfc-test-entry")),
    "非 KFC 条目必须无损迁入嵌套数组（0.1.1 在此静默丢弃）"
  );
  assert.ok(
    nested.some((entry) => JSON.stringify(entry).includes("kfc-hook-helper")),
    "KFC 旧条目迁入嵌套"
  );
  assert.ok(
    nested.some((entry) => JSON.stringify(entry).includes("unrelated-nested-entry")),
    "既有嵌套条目不动"
  );
  for (const event of ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]) {
    assert.ok(
      Array.isArray(config.hooks[event]) && config.hooks[event].some((e) => JSON.stringify(e).includes("kfc-hook-helper")),
      `${event} 必须装上 KFC hook`
    );
  }
  assert.equal(config.otherSetting, true, "无关键不动");

  assert.ok(backupNames(home).length === 1, "首次安装必须留备份");
  const backup = JSON.parse(fs.readFileSync(path.join(home, ".codex", backupNames(home)[0]), "utf8"));
  assert.equal(
    JSON.stringify(backup), JSON.stringify(JSON.parse(original)),
    "备份必须含完整原始配置（用户唯一自救锚点）"
  );
  fs.rmSync(home, { recursive: true, force: true });
});

test("case2 纯非 KFC 数组原样保留：不是 KFC 的东西不迁不删（对照组）", () => {
  const home = makeHome([NON_KFC_ENTRY]);
  const run = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.result.ok, true);
  assert.equal(result.result.migrated, false, "无可迁条目不得虚报 migrated");

  const config = readConfig(home);
  assert.deepEqual(config.UserPromptSubmit, [NON_KFC_ENTRY], "顶层纯非 KFC 数组必须原样保留");
  assert.equal(config.otherSetting, true);
  assert.ok(backupNames(home).length === 1);
  fs.rmSync(home, { recursive: true, force: true });
});

test("case3 纯 KFC 数组照常迁入嵌套（对照组：原行为不回归）", () => {
  const home = makeHome([KFC_ENTRY]);
  const run = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.result.ok, true);
  assert.equal(result.result.migrated, true);

  const config = readConfig(home);
  assert.equal(config.UserPromptSubmit, undefined);
  assert.ok(
    config.hooks.UserPromptSubmit.some((entry) => JSON.stringify(entry).includes("kfc-hook-helper")),
    "KFC 旧条目迁入嵌套"
  );
  assert.ok(
    !JSON.stringify(config).includes("non-kfc-test-entry"),
    "纯 KFC fixture 不该长出非 KFC 条目"
  );
  fs.rmSync(home, { recursive: true, force: true });
});

test("hooks off 只摘 KFC：迁移进来的非 KFC 条目保留在场（对称性）", () => {
  const home = makeHome([NON_KFC_ENTRY, KFC_ENTRY]);
  assert.equal(runHelper(home, ["install", "--agent", "codex"]).status, 0);
  const off = runHelper(home, ["remove", "--agent", "codex"]);
  assert.equal(off.status, 0, off.stderr);
  const offResult = JSON.parse(off.stdout);
  assert.equal(offResult.result.ok, true);
  assert.equal(offResult.result.removed, true);

  const config = readConfig(home);
  assert.ok(
    config.hooks.UserPromptSubmit.some((entry) => JSON.stringify(entry).includes("non-kfc-test-entry")),
    "hooks off 必须保留非 KFC 条目（0.1.1 迁移丢条目导致 off 无可保）"
  );
  assert.ok(
    config.hooks.UserPromptSubmit.some((entry) => JSON.stringify(entry).includes("unrelated-nested-entry")),
    "既有嵌套条目保留"
  );
  assert.equal(markerCount(config), 0, "KFC hook 全部摘除");
  assert.equal(config.otherSetting, true);
  fs.rmSync(home, { recursive: true, force: true });
});

test("重复 install 幂等：非 KFC 条目不翻倍、KFC hook 不重复", () => {
  const home = makeHome([NON_KFC_ENTRY, KFC_ENTRY]);
  assert.equal(runHelper(home, ["install", "--agent", "codex"]).status, 0);
  const first = readConfig(home);
  const firstMarkers = markerCount(first);

  const second = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(second.status, 0, second.stderr);
  const secondResult = JSON.parse(second.stdout);
  assert.equal(secondResult.result.ok, true);
  assert.equal(secondResult.result.migrated, false, "二次安装无可再迁");
  assert.deepEqual(secondResult.result.installed_events, [], "二次安装零新装");

  const secondConfig = readConfig(home);
  assert.deepEqual(secondConfig, first, "重复 on 后配置语义不变（幂等）");
  assert.equal(markerCount(secondConfig), firstMarkers, "KFC hook 不重复");
  const nonKfcCount = JSON.stringify(secondConfig.hooks.UserPromptSubmit).split("non-kfc-test-entry").length - 1;
  assert.equal(nonKfcCount, 1, "非 KFC 条目不翻倍");
  fs.rmSync(home, { recursive: true, force: true });
});
